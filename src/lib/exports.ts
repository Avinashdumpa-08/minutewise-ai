import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { jsPDF } from 'jspdf';
import type { ActionItem, MeetingRecord } from '../types';

function safeFileBase(title: string): string {
  const cleaned = title.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return cleaned || 'minutewise_meeting';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportMeetingAsTxt(meeting: MeetingRecord): void {
  const lines = [
    meeting.title,
    `Date: ${meeting.meetingDate} | Duration: ${meeting.duration} | Participants: ${meeting.participants}`,
    `Language: ${meeting.detectedLanguage} -> ${meeting.outputLanguage}`,
    '',
    'MAIN TOPIC',
    meeting.mainTopic,
    '',
    'SUMMARY',
    meeting.shortSummary,
    '',
    'DISCUSSION POINTS',
    ...(meeting.discussionPoints.length ? meeting.discussionPoints.map((p) => `- ${p}`) : ['- None listed']),
    '',
    'KEY DECISIONS',
    ...(meeting.keyDecisions.length ? meeting.keyDecisions.map((d) => `- ${d}`) : ['- None listed']),
    '',
    'ACTION ITEMS',
    ...(meeting.actionItems.length
      ? meeting.actionItems.map((a) => {
          const quote =
            a.sourceSentence && a.sourceSentence !== 'Not specified'
              ? `\n  Evidence: "${a.sourceSentence}"`
              : '';
          const state = a.confirmed === false ? 'Draft' : 'Confirmed';
          return `- [${a.status} | ${state}] ${a.description} (Owner: ${a.assignedTo} | Due: ${a.deadline} | Priority: ${a.priority})${quote}`;
        })
      : ['- None listed']),
    '',
    'UNRESOLVED QUESTIONS',
    ...(meeting.unresolvedQuestions.length
      ? meeting.unresolvedQuestions.map((q) => `- ${q}`)
      : ['- None listed']),
    '',
    'IMPORTANT DATES',
    ...(meeting.importantDates.length ? meeting.importantDates.map((d) => `- ${d}`) : ['- None listed']),
    '',
    'TRANSCRIPT',
    meeting.transcript,
  ];
  triggerDownload(
    new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
    `${safeFileBase(meeting.title)}.txt`,
  );
}

export function exportMeetingAsJson(meeting: MeetingRecord): void {
  const payload = {
    id: meeting.id,
    title: meeting.title,
    meetingDate: meeting.meetingDate,
    duration: meeting.duration,
    participants: meeting.participants,
    mainTopic: meeting.mainTopic,
    detectedLanguage: meeting.detectedLanguage,
    outputLanguage: meeting.outputLanguage,
    shortSummary: meeting.shortSummary,
    discussionPoints: meeting.discussionPoints,
    keyDecisions: meeting.keyDecisions,
    unresolvedQuestions: meeting.unresolvedQuestions,
    importantDates: meeting.importantDates,
    actionItems: meeting.actionItems,
    transcript: meeting.transcript,
  };
  triggerDownload(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
    `${safeFileBase(meeting.title)}.json`,
  );
}

export function exportMeetingAsPdf(meeting: MeetingRecord): void {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 44;
  const maxWidth = pdf.internal.pageSize.getWidth() - margin * 2;
  const pageHeight = pdf.internal.pageSize.getHeight();
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 48) {
      pdf.addPage();
      y = 52;
    }
  };

  const writeText = (text: string, size: number, bold = false, gapAfter = 10) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(text, maxWidth) as string[];
    ensureSpace(lines.length * (size + 4) + gapAfter);
    pdf.text(lines, margin, y);
    y += lines.length * (size + 4) + gapAfter;
  };

  pdf.setTextColor(30, 58, 138);
  writeText(meeting.title, 18, true, 6);
  pdf.setTextColor(71, 85, 105);
  writeText(
    `${meeting.meetingDate}  |  ${meeting.duration}  |  ${meeting.detectedLanguage} -> ${meeting.outputLanguage}`,
    10,
    false,
    4,
  );
  writeText(`Participants: ${meeting.participants}`, 10, false, 16);

  pdf.setTextColor(15, 23, 42);
  writeText('Summary', 12, true, 4);
  writeText(meeting.shortSummary, 10.5, false, 12);

  if (meeting.keyDecisions.length > 0) {
    writeText('Key Decisions', 12, true, 4);
    meeting.keyDecisions.forEach((d) => writeText(`- ${d}`, 10.5, false, 4));
    y += 8;
  }

  if (meeting.actionItems.length > 0) {
    writeText('Action Items', 12, true, 4);
    meeting.actionItems.forEach((a) => {
      const state = a.confirmed === false ? 'Draft' : 'Confirmed';
      writeText(
        `- [${a.status} | ${state}] ${a.description} (${a.assignedTo} | Due: ${a.deadline} | ${a.priority})`,
        10,
        false,
        a.sourceSentence && a.sourceSentence !== 'Not specified' ? 2 : 4,
      );
      if (a.sourceSentence && a.sourceSentence !== 'Not specified') {
        writeText(`  Source: "${a.sourceSentence}"`, 8.5, false, 5);
      }
    });
    y += 8;
  }

  if (meeting.unresolvedQuestions.length > 0) {
    writeText('Unresolved Questions', 12, true, 4);
    meeting.unresolvedQuestions.forEach((q) => writeText(`- ${q}`, 10.5, false, 4));
    y += 8;
  }

  writeText('Transcript', 12, true, 4);
  writeText(meeting.transcript, 9.5, false, 6);

  pdf.save(`${safeFileBase(meeting.title)}.pdf`);
}

export async function exportMeetingAsDocx(meeting: MeetingRecord): Promise<void> {
  const children: Paragraph[] = [
    new Paragraph({
      text: meeting.title,
      heading: HeadingLevel.TITLE,
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `${meeting.meetingDate} · ${meeting.duration} · ${meeting.detectedLanguage} → ${meeting.outputLanguage}`,
          color: '475569',
        }),
      ],
    }),
    new Paragraph({ text: `Participants: ${meeting.participants}` }),
    new Paragraph({ text: 'Summary', heading: HeadingLevel.HEADING_1 }),
    ...meeting.shortSummary
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => new Paragraph({ text: line.trim() })),
    new Paragraph({ text: 'Discussion Points', heading: HeadingLevel.HEADING_1 }),
    ...(meeting.discussionPoints.length
      ? meeting.discussionPoints.map((p) => new Paragraph({ text: p, bullet: { level: 0 } }))
      : [new Paragraph({ text: 'None listed.' })]),
    new Paragraph({ text: 'Key Decisions', heading: HeadingLevel.HEADING_1 }),
    ...(meeting.keyDecisions.length
      ? meeting.keyDecisions.map((d) => new Paragraph({ text: d, bullet: { level: 0 } }))
      : [new Paragraph({ text: 'None listed.' })]),
    new Paragraph({ text: 'Action Items', heading: HeadingLevel.HEADING_1 }),
    ...(meeting.actionItems.length
      ? meeting.actionItems.map((a) => {
          const state = a.confirmed === false ? 'Draft' : 'Confirmed';
          const evidence =
            a.sourceSentence && a.sourceSentence !== 'Not specified'
              ? ` | Evidence: "${a.sourceSentence}"`
              : '';
          return new Paragraph({
            text: `[${a.status} | ${state}] ${a.description} — Owner: ${a.assignedTo}, Due: ${a.deadline}, Priority: ${a.priority}${evidence}`,
            bullet: { level: 0 },
          });
        })
      : [new Paragraph({ text: 'None listed.' })]),
    new Paragraph({ text: 'Transcript', heading: HeadingLevel.HEADING_1 }),
    new Paragraph({ text: meeting.transcript }),
  ];

  const doc = new Document({
    sections: [{ children }],
  });
  const blob = await Packer.toBlob(doc);
  triggerDownload(blob, `${safeFileBase(meeting.title)}.docx`);
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsLocalDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
}

function formatIcsUtcStamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function parseDeadlineDate(deadline: string): Date {
  const now = new Date();
  const fallback = new Date(now);
  fallback.setDate(fallback.getDate() + 1);
  fallback.setHours(9, 0, 0, 0);

  const cleaned = deadline.trim();
  if (!cleaned || /^not specified$/i.test(cleaned)) return fallback;

  const lower = cleaned.toLowerCase();
  if (lower.includes('today')) {
    const d = new Date(now);
    d.setHours(17, 0, 0, 0);
    return d;
  }
  if (lower.includes('tomorrow')) {
    return fallback;
  }

  // Try direct Date.parse (handles ISO, "December 26, 2026", "Friday, Dec 26, 2026", etc.)
  const strippedWeekday = cleaned.replace(/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday),?\s+/i, '');
  let parsed = Date.parse(strippedWeekday);
  if (Number.isNaN(parsed)) {
    parsed = Date.parse(`${strippedWeekday} ${now.getFullYear()}`);
  }
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    if (d.getFullYear() < 2000) {
      d.setFullYear(now.getFullYear());
    }
    if (d.getHours() === 0 && d.getMinutes() === 0) {
      d.setHours(9, 0, 0, 0);
    }
    return d;
  }

  // Match weekday names like "Friday"
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dayIdx = weekdays.findIndex((day) => lower.includes(day));
  if (dayIdx >= 0) {
    const d = new Date(now);
    let diff = (dayIdx - d.getDay() + 7) % 7;
    if (diff === 0) diff = 7;
    d.setDate(d.getDate() + diff);
    d.setHours(9, 0, 0, 0);
    return d;
  }

  return fallback;
}

function buildIcsEvent(task: ActionItem, meetingTitle: string, uidSuffix: string): string[] {
  const start = parseDeadlineDate(task.deadline);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const descParts = [
    `Meeting: ${meetingTitle}`,
    `Owner: ${task.assignedTo}`,
    `Priority: ${task.priority}`,
    `Status: ${task.status}`,
    `Deadline stated: ${task.deadline}`,
  ];
  if (task.sourceSentence && task.sourceSentence !== 'Not specified') {
    descParts.push(`Transcript evidence: "${task.sourceSentence}"`);
  }
  return [
    'BEGIN:VEVENT',
    `UID:${uidSuffix}@minutewise.ai`,
    `DTSTAMP:${formatIcsUtcStamp(new Date())}`,
    `DTSTART:${formatIcsLocalDate(start)}`,
    `DTEND:${formatIcsLocalDate(end)}`,
    `SUMMARY:${escapeIcsText(task.description.slice(0, 200))}`,
    `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Reminder: ${task.description.slice(0, 120)}`)}`,
    'END:VALARM',
    'END:VEVENT',
  ];
}

export function exportTaskAsCalendarIcs(task: ActionItem, meetingTitle: string): void {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MinuteWise AI//Meeting Task Reminder//EN',
    'CALSCALE:GREGORIAN',
    ...buildIcsEvent(task, meetingTitle, `${task.id}-${Date.now()}`),
    'END:VCALENDAR',
  ];
  triggerDownload(
    new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' }),
    `${safeFileBase(task.description)}.ics`,
  );
}

export function exportAllTasksAsCalendarIcs(
  tasks: { task: ActionItem; meetingTitle: string }[],
  filenameBase = 'minutewise_tasks',
): void {
  if (tasks.length === 0) return;
  const now = Date.now();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MinuteWise AI//Meeting Task Reminders//EN',
    'CALSCALE:GREGORIAN',
    ...tasks.flatMap((entry, idx) =>
      buildIcsEvent(entry.task, entry.meetingTitle, `${entry.task.id}-${idx}-${now}`),
    ),
    'END:VCALENDAR',
  ];
  triggerDownload(
    new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' }),
    `${safeFileBase(filenameBase)}.ics`,
  );
}


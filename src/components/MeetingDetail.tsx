import { useState } from 'react';
import {
  CalendarPlus,
  Check,
  Copy,
  Download,
  Loader2,
  Send,
  Trash2,
} from 'lucide-react';
import {
  askMeetingQuestion,
  generateMeetingRecap,
  translateMeetingSummary,
} from '../lib/api';
import {
  exportAllTasksAsCalendarIcs,
  exportMeetingAsDocx,
  exportMeetingAsJson,
  exportMeetingAsPdf,
  exportMeetingAsTxt,
  exportTaskAsCalendarIcs,
} from '../lib/exports';
import {
  OUTPUT_LANGUAGES,
  type ActionStatus,
  type MeetingRecord,
  type OutputLanguage,
  type RecapResult,
} from '../types';

interface MeetingDetailProps {
  meeting: MeetingRecord;
  onUpdateMeeting: (meetingId: string, patch: Partial<MeetingRecord>) => Promise<void>;
  onDeleteMeeting: (meetingId: string) => Promise<void>;
  onOpenTaskReview?: () => void;
}

type DetailTab = 'summary' | 'actions' | 'transcript' | 'recap';

export function MeetingDetail({
  meeting,
  onUpdateMeeting,
  onDeleteMeeting,
  onOpenTaskReview,
}: MeetingDetailProps) {
  const [activeTab, setActiveTab] = useState<DetailTab>('summary');
  const [targetLanguage, setTargetLanguage] = useState<OutputLanguage>(meeting.outputLanguage);
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState('');

  const [tone, setTone] = useState<'professional' | 'concise' | 'friendly'>('professional');
  const [recap, setRecap] = useState<RecapResult | null>(null);
  const [recapLoading, setRecapLoading] = useState(false);
  const [recapError, setRecapError] = useState('');

  const [question, setQuestion] = useState('');
  const [qaItems, setQaItems] = useState<{ q: string; a: string }[]>([]);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState('');

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard API may be blocked in restricted contexts
    }
  };

  const handleTranslate = async () => {
    if (targetLanguage === meeting.outputLanguage) return;
    setTranslating(true);
    setTranslateError('');
    try {
      const translated = await translateMeetingSummary(meeting, targetLanguage);
      await onUpdateMeeting(meeting.id, translated);
    } catch (err) {
      setTranslateError(err instanceof Error ? err.message : 'Translation failed.');
    } finally {
      setTranslating(false);
    }
  };

  const handleStatusChange = async (taskId: string, nextStatus: ActionStatus) => {
    const updatedItems = meeting.actionItems.map((item) =>
      item.id === taskId
        ? {
            ...item,
            status: nextStatus,
            ...(nextStatus === 'Completed' ? { confirmed: true } : {}),
          }
        : item,
    );
    await onUpdateMeeting(meeting.id, { actionItems: updatedItems });
  };

  const handleConfirmTask = async (taskId: string) => {
    const updatedItems = meeting.actionItems.map((item) =>
      item.id === taskId ? { ...item, confirmed: true } : item,
    );
    await onUpdateMeeting(meeting.id, { actionItems: updatedItems });
  };

  const handleGenerateRecap = async () => {
    setRecapLoading(true);
    setRecapError('');
    try {
      const res = await generateMeetingRecap(meeting, tone);
      setRecap(res);
    } catch (err) {
      setRecapError(err instanceof Error ? err.message : 'Could not draft recap.');
    } finally {
      setRecapLoading(false);
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (trimmed.length < 3) return;
    setAsking(true);
    setAskError('');
    try {
      const answer = await askMeetingQuestion(meeting, trimmed);
      setQaItems((prev) => [{ q: trimmed, a: answer }, ...prev]);
      setQuestion('');
    } catch (err) {
      setAskError(err instanceof Error ? err.message : 'Could not answer question.');
    } finally {
      setAsking(false);
    }
  };

  const handleDocxExport = async () => {
    setExportingDocx(true);
    try {
      await exportMeetingAsDocx(meeting);
    } finally {
      setExportingDocx(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteMeeting(meeting.id);
    } finally {
      setDeleting(false);
    }
  };

  const tabs: { id: DetailTab; label: string }[] = [
    { id: 'summary', label: 'Summary' },
    { id: 'actions', label: `Action Items (${meeting.actionItems.length})` },
    { id: 'transcript', label: 'Transcript' },
    { id: 'recap', label: 'Recap & Q&A' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <h1 className="text-2xl font-semibold text-[#0F172A] tracking-tight text-balance">
              {meeting.title}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#64748B]">
              <span className="tabular-nums">{meeting.meetingDate}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{meeting.duration}</span>
              <span aria-hidden="true">·</span>
              <span>{meeting.detectedLanguage}</span>
              <span aria-hidden="true">/</span>
              <span>{meeting.outputLanguage}</span>
            </div>
            {meeting.participants && meeting.participants !== 'Not specified' && (
              <p className="text-sm text-[#475569]">Participants: {meeting.participants}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => exportMeetingAsPdf(meeting)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              PDF
            </button>
            <button
              type="button"
              disabled={exportingDocx}
              onClick={handleDocxExport}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {exportingDocx ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              DOCX
            </button>
            <button
              type="button"
              onClick={() => exportMeetingAsTxt(meeting)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#334155] bg-white hover:bg-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
            >
              TXT
            </button>
            <button
              type="button"
              onClick={() => exportMeetingAsJson(meeting)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#334155] bg-white hover:bg-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
            >
              JSON
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleDelete}
              aria-label="Delete meeting"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#FECACA] text-[#B91C1C] bg-white hover:bg-[#FEF2F2] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
          </div>
        </div>

        {/* Tab controls */}
        <div className="mt-6 flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit max-w-full overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white text-[#1E3A8A] shadow-sm'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary Tab */}
      {activeTab === 'summary' && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl divide-y divide-[#E2E8F0]">
          <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#0F172A]">Executive Summary</h2>
              <p className="text-xs text-[#64748B]">Main topic: {meeting.mainTopic}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                value={targetLanguage}
                onChange={(e) => setTargetLanguage(e.target.value as OutputLanguage)}
                aria-label="Translate summary language"
                className="px-3 py-2 text-xs rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              >
                {OUTPUT_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={translating || targetLanguage === meeting.outputLanguage}
                onClick={handleTranslate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {translating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Translate
              </button>
            </div>
          </div>

          <div className="p-6 space-y-6">
            {translateError && (
              <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3">
                {translateError}
              </div>
            )}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[#64748B] tabular-nums">
                  {
                    meeting.shortSummary
                      .split(/\r?\n/)
                      .filter((line) => line.trim().length > 0).length
                  }{' '}
                  lines
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('summary', meeting.shortSummary)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] transition-colors cursor-pointer"
                >
                  {copiedKey === 'summary' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy summary
                    </>
                  )}
                </button>
              </div>
              <div className="text-[14px] leading-relaxed text-[#1E293B] whitespace-pre-line max-w-4xl bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-5 max-h-[540px] overflow-y-auto">
                {meeting.shortSummary}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 pt-2">
              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-[#1E3A8A]">Key Decisions</h3>
                {meeting.keyDecisions.length > 0 ? (
                  <ul className="space-y-2 text-sm text-[#334155]">
                    {meeting.keyDecisions.map((item, idx) => (
                      <li key={idx} className="pb-2 border-b border-[#F1F5F9] last:border-none">
                        {item}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-[#64748B]">No confirmed decisions recorded.</p>
                )}
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-[#1E3A8A]">Discussion Points</h3>
                {meeting.discussionPoints.length > 0 ? (
                  <ul className="space-y-2 text-sm text-[#334155]">
                    {meeting.discussionPoints.map((item, idx) => (
                      <li key={idx} className="pb-2 border-b border-[#F1F5F9] last:border-none">
                        {item}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-[#64748B]">No discussion points listed.</p>
                )}
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-[#1E3A8A]">Unresolved Questions</h3>
                {meeting.unresolvedQuestions.length > 0 ? (
                  <ul className="space-y-2 text-sm text-[#334155]">
                    {meeting.unresolvedQuestions.map((item, idx) => (
                      <li key={idx} className="pb-2 border-b border-[#F1F5F9] last:border-none">
                        {item}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-[#64748B]">No open questions noted.</p>
                )}
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-[#1E3A8A]">Important Dates</h3>
                {meeting.importantDates.length > 0 ? (
                  <ul className="space-y-2 text-sm text-[#334155]">
                    {meeting.importantDates.map((item, idx) => (
                      <li key={idx} className="pb-2 border-b border-[#F1F5F9] last:border-none tabular-nums">
                        {item}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-[#64748B]">No dates mentioned.</p>
                )}
              </section>
            </div>
          </div>
        </div>
      )}

      {/* Action Items Tab */}
      {activeTab === 'actions' && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          {meeting.actionItems.length > 0 && (
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-[#475569] tabular-nums">
                {meeting.actionItems.filter((a) => a.status === 'Completed').length} of{' '}
                {meeting.actionItems.length} completed ·{' '}
                {meeting.actionItems.filter((a) => a.confirmed === false).length} draft
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    exportAllTasksAsCalendarIcs(
                      meeting.actionItems.map((task) => ({ task, meetingTitle: meeting.title })),
                      `${meeting.title}_tasks`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#334155] hover:text-[#1D4ED8] cursor-pointer"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  Export reminders (.ics)
                </button>
                {onOpenTaskReview && (
                  <button
                    type="button"
                    onClick={onOpenTaskReview}
                    className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    Open Task Review
                  </button>
                )}
              </div>
            </div>
          )}
          {meeting.actionItems.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#64748B]">
              No action items were extracted from this meeting.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-medium text-[#64748B]">
                    <th className="py-3 px-4 w-10">Done</th>
                    <th className="py-3 px-4">Task &amp; Evidence</th>
                    <th className="py-3 px-4 whitespace-nowrap">Owner</th>
                    <th className="py-3 px-4 whitespace-nowrap">Deadline</th>
                    <th className="py-3 px-4 whitespace-nowrap">Priority</th>
                    <th className="py-3 px-4 whitespace-nowrap">Status</th>
                    <th className="py-3 px-4 whitespace-nowrap text-right">Reminder</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-sm">
                  {meeting.actionItems.map((item) => {
                    const done = item.status === 'Completed';
                    const isDraft = item.confirmed === false;
                    const hasQuote =
                      item.sourceSentence && item.sourceSentence !== 'Not specified';
                    return (
                      <tr key={item.id} className="hover:bg-[#F8FAFC] transition-colors">
                        <td className="py-3 px-4 align-top">
                          <button
                            type="button"
                            aria-label={done ? 'Reopen task' : 'Complete task'}
                            onClick={() =>
                              void handleStatusChange(item.id, done ? 'Pending' : 'Completed')
                            }
                            className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center cursor-pointer ${
                              done
                                ? 'bg-[#047857] border-[#047857] text-white'
                                : 'border-[#94A3B8] bg-white hover:border-[#1D4ED8]'
                            }`}
                          >
                            {done && <Check className="w-3.5 h-3.5" />}
                          </button>
                        </td>
                        <td className="py-3 px-4 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={
                                done ? 'line-through text-[#64748B]' : 'text-[#0F172A]'
                              }
                            >
                              {item.description}
                            </span>
                            {isDraft && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
                                Draft
                              </span>
                            )}
                            {isDraft && (
                              <button
                                type="button"
                                onClick={() => void handleConfirmTask(item.id)}
                                className="text-[11px] font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                              >
                                Confirm
                              </button>
                            )}
                          </div>
                          {hasQuote && (
                            <p className="text-xs text-[#64748B] italic border-l-2 border-[#CBD5E1] pl-2">
                              &ldquo;{item.sourceSentence}&rdquo;
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-[#475569] whitespace-nowrap align-top">
                          {item.assignedTo}
                        </td>
                        <td className="py-3 px-4 text-[#475569] whitespace-nowrap tabular-nums align-top">
                          {item.deadline}
                        </td>
                        <td className="py-3 px-4 text-[#334155] whitespace-nowrap align-top">
                          {item.priority}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <select
                            value={item.status}
                            onChange={(e) =>
                              handleStatusChange(item.id, e.target.value as ActionStatus)
                            }
                            aria-label={`Status for ${item.description}`}
                            className="px-2.5 py-1.5 text-xs rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                          >
                            <option value="Pending">Pending</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Completed">Completed</option>
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap align-top">
                          <button
                            type="button"
                            onClick={() => exportTaskAsCalendarIcs(item, meeting.title)}
                            title="Add to calendar (.ics)"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] cursor-pointer"
                          >
                            <CalendarPlus className="w-3.5 h-3.5" />
                            .ics
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Transcript Tab */}
      {activeTab === 'transcript' && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-[#0F172A]">Full Transcript</h2>
            <button
              type="button"
              onClick={() => handleCopy('transcript', meeting.transcript)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#1E3A8A] hover:bg-[#EFF6FF] transition-colors cursor-pointer"
            >
              {copiedKey === 'transcript' ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy text
                </>
              )}
            </button>
          </div>
          <div className="text-sm leading-relaxed text-[#334155] whitespace-pre-wrap max-w-4xl font-sans">
            {meeting.transcript}
          </div>
        </div>
      )}

      {/* Recap & Q&A Tab */}
      {activeTab === 'recap' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-[#0F172A]">Follow-Up Recap</h2>
              <div className="flex items-center gap-2">
                <select
                  value={tone}
                  onChange={(e) =>
                    setTone(e.target.value as 'professional' | 'concise' | 'friendly')
                  }
                  aria-label="Recap tone"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A]"
                >
                  <option value="professional">Professional</option>
                  <option value="concise">Concise</option>
                  <option value="friendly">Friendly</option>
                </select>
                <button
                  type="button"
                  disabled={recapLoading}
                  onClick={handleGenerateRecap}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  {recapLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Draft recap
                </button>
              </div>
            </div>

            {recapError && (
              <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3">
                {recapError}
              </div>
            )}

            {!recap ? (
              <p className="text-sm text-[#64748B]">
                Choose a tone and draft a follow-up email and concise team chat message based on
                this meeting.
              </p>
            ) : (
              <div className="space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#1E3A8A]">Email</h3>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy('email', `Subject: ${recap.emailSubject}\n\n${recap.emailBody}`)
                      }
                      className="text-xs text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {copiedKey === 'email' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="text-sm font-medium text-[#0F172A]">
                    Subject: {recap.emailSubject}
                  </p>
                  <p className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed">
                    {recap.emailBody}
                  </p>
                </div>

                <div className="pt-4 border-t border-[#E2E8F0] space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#1E3A8A]">Team Chat</h3>
                    <button
                      type="button"
                      onClick={() => handleCopy('chat', recap.chatRecap)}
                      className="text-xs text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {copiedKey === 'chat' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed">
                    {recap.chatRecap}
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#0F172A]">Ask This Meeting</h2>
            <form onSubmit={handleAsk} className="flex items-center gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="What deadline was agreed for the release?"
                className="flex-1 min-w-0 px-3.5 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
              <button
                type="submit"
                disabled={asking || question.trim().length < 3}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {asking ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                Ask
              </button>
            </form>

            {askError && (
              <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3">
                {askError}
              </div>
            )}

            {qaItems.length === 0 ? (
              <p className="text-sm text-[#64748B]">
                Answers are grounded strictly in this meeting transcript, summary, and action items.
              </p>
            ) : (
              <div className="space-y-4 pt-2">
                {qaItems.map((qa, idx) => (
                  <div key={idx} className="pb-4 border-b border-[#F1F5F9] last:border-none space-y-1.5">
                    <p className="text-sm font-medium text-[#1E3A8A]">{qa.q}</p>
                    <p className="text-sm text-[#334155] leading-relaxed whitespace-pre-wrap">
                      {qa.a}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

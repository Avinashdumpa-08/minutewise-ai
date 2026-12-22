import { auth } from './firebase';
import type {
  ActionItem,
  InputLanguage,
  MeetingRecord,
  OutputLanguage,
  RecapResult,
  SummaryLength,
  TranscribeResponse,
} from '../types';

async function getAuthToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use this feature.');
  }
  return user.getIdToken();
}

async function readJsonSafe<T>(res: Response): Promise<T & { error?: string; errorCode?: string }> {
  const text = await res.text();
  if (!text) {
    return {} as T & { error?: string; errorCode?: string };
  }
  try {
    return JSON.parse(text) as T & { error?: string; errorCode?: string };
  } catch {
    return { error: `Unexpected server response (HTTP ${res.status}).` } as T & {
      error?: string;
      errorCode?: string;
    };
  }
}

export async function transcribeAudioFile(
  file: File,
  inputLanguage: InputLanguage,
  skipLanguageDetection = false,
): Promise<TranscribeResponse> {
  const token = await getAuthToken();
  const formData = new FormData();
  formData.append('audio', file);
  formData.append('inputLanguage', inputLanguage);
  if (skipLanguageDetection) {
    formData.append('skipLanguageDetection', 'true');
  }

  const res = await fetch('/api/audio/transcribe', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });

  const data = await readJsonSafe<TranscribeResponse>(res);
  if (!res.ok || !data.success) {
    const err = new Error(data.error || `Transcription failed (HTTP ${res.status}).`) as Error & {
      errorCode?: string;
      status?: number;
    };
    err.errorCode = data.errorCode;
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function summarizeTranscript(params: {
  transcript: string;
  inputLanguage: InputLanguage;
  outputLanguage: OutputLanguage;
  meetingTitle?: string;
  duration?: string;
  summaryLength?: SummaryLength;
}): Promise<{
  title: string;
  meetingDate: string;
  duration: string;
  participants: string;
  mainTopic: string;
  detectedLanguage: string;
  outputLanguage: OutputLanguage;
  shortSummary: string;
  discussionPoints: string[];
  keyDecisions: string[];
  unresolvedQuestions: string[];
  importantDates: string[];
  actionItems: Omit<ActionItem, 'id' | 'status'>[];
}> {
  const token = await getAuthToken();
  const res = await fetch('/api/meetings/summarize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });

  const data = await readJsonSafe<{
    success?: boolean;
    title: string;
    meetingDate: string;
    duration: string;
    participants: string;
    mainTopic: string;
    detectedLanguage: string;
    outputLanguage: OutputLanguage;
    shortSummary: string;
    discussionPoints: string[];
    keyDecisions: string[];
    unresolvedQuestions: string[];
    importantDates: string[];
    actionItems: Omit<ActionItem, 'id' | 'status'>[];
  }>(res);

  if (!res.ok || !data.success) {
    throw new Error(data.error || `Summarization failed (HTTP ${res.status}).`);
  }
  return data;
}

export async function translateMeetingSummary(
  meeting: MeetingRecord,
  targetLanguage: OutputLanguage,
): Promise<Partial<MeetingRecord>> {
  const token = await getAuthToken();
  const res = await fetch('/api/meetings/translate', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      targetLanguage,
      title: meeting.title,
      mainTopic: meeting.mainTopic,
      shortSummary: meeting.shortSummary,
      discussionPoints: meeting.discussionPoints,
      keyDecisions: meeting.keyDecisions,
      unresolvedQuestions: meeting.unresolvedQuestions,
      importantDates: meeting.importantDates,
      actionItems: meeting.actionItems.map(({ id, description, assignedTo, deadline, priority }) => ({
        id,
        description,
        assignedTo,
        deadline,
        priority,
      })),
    }),
  });

  const data = await readJsonSafe<{
    success?: boolean;
    outputLanguage: OutputLanguage;
    title: string;
    mainTopic: string;
    shortSummary: string;
    discussionPoints: string[];
    keyDecisions: string[];
    unresolvedQuestions: string[];
    importantDates: string[];
    actionItems: {
      id?: string;
      description: string;
      assignedTo: string;
      deadline: string;
      priority: 'High' | 'Medium' | 'Low';
    }[];
  }>(res);

  if (!res.ok || !data.success) {
    throw new Error(data.error || `Translation failed (HTTP ${res.status}).`);
  }

  return {
    outputLanguage: data.outputLanguage,
    title: data.title,
    mainTopic: data.mainTopic,
    shortSummary: data.shortSummary,
    discussionPoints: data.discussionPoints,
    keyDecisions: data.keyDecisions,
    unresolvedQuestions: data.unresolvedQuestions,
    importantDates: data.importantDates,
    actionItems: data.actionItems.map((item, idx) => ({
      id: item.id || meeting.actionItems[idx]?.id || `task_${idx + 1}`,
      description: item.description,
      assignedTo: item.assignedTo,
      deadline: item.deadline,
      priority: item.priority,
      status: meeting.actionItems[idx]?.status || 'Pending',
      ...(meeting.actionItems[idx]?.sourceSentence
        ? { sourceSentence: meeting.actionItems[idx].sourceSentence }
        : {}),
      ...(typeof meeting.actionItems[idx]?.confirmed === 'boolean'
        ? { confirmed: meeting.actionItems[idx].confirmed }
        : {}),
    })),
  };
}

export async function generateMeetingRecap(
  meeting: MeetingRecord,
  tone: 'professional' | 'concise' | 'friendly',
): Promise<RecapResult> {
  const token = await getAuthToken();
  const res = await fetch('/api/meetings/recap', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      outputLanguage: meeting.outputLanguage,
      tone,
      title: meeting.title,
      meetingDate: meeting.meetingDate,
      duration: meeting.duration,
      participants: meeting.participants,
      mainTopic: meeting.mainTopic,
      shortSummary: meeting.shortSummary,
      keyDecisions: meeting.keyDecisions,
      unresolvedQuestions: meeting.unresolvedQuestions,
      importantDates: meeting.importantDates,
      actionItems: meeting.actionItems.map(({ description, assignedTo, deadline, priority, status }) => ({
        description,
        assignedTo,
        deadline,
        priority,
        status,
      })),
    }),
  });

  const data = await readJsonSafe<RecapResult & { success?: boolean }>(res);
  if (!res.ok || !data.success) {
    throw new Error(data.error || `Recap generation failed (HTTP ${res.status}).`);
  }
  return data;
}

export async function askMeetingQuestion(
  meeting: MeetingRecord,
  question: string,
): Promise<string> {
  const token = await getAuthToken();
  const res = await fetch('/api/meetings/ask', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      question,
      outputLanguage: meeting.outputLanguage,
      title: meeting.title,
      meetingDate: meeting.meetingDate,
      participants: meeting.participants,
      shortSummary: meeting.shortSummary,
      keyDecisions: meeting.keyDecisions,
      unresolvedQuestions: meeting.unresolvedQuestions,
      importantDates: meeting.importantDates,
      actionItems: meeting.actionItems.map(({ description, assignedTo, deadline, priority, status }) => ({
        description,
        assignedTo,
        deadline,
        priority,
        status,
      })),
      transcript: meeting.transcript,
    }),
  });

  const data = await readJsonSafe<{ success?: boolean; answer?: string }>(res);
  if (!res.ok || !data.success || !data.answer) {
    throw new Error(data.error || `Could not answer question (HTTP ${res.status}).`);
  }
  return data.answer;
}

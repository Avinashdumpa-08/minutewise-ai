export const OUTPUT_LANGUAGES = [
  'English',
  'Telugu',
  'Hindi',
  'Tamil',
  'Kannada',
  'Malayalam',
  'Bengali',
  'Marathi',
  'Spanish',
  'French',
  'German',
  'Japanese',
  'Chinese',
] as const;

export type OutputLanguage = (typeof OUTPUT_LANGUAGES)[number];

export const INPUT_LANGUAGES = ['Auto Detect Language', ...OUTPUT_LANGUAGES] as const;

export type InputLanguage = (typeof INPUT_LANGUAGES)[number];

export type ActionPriority = 'High' | 'Medium' | 'Low';
export type ActionStatus = 'Pending' | 'In Progress' | 'Completed';
export type SummaryLength = 'standard' | 'detailed';

export interface ActionItem {
  id: string;
  description: string;
  assignedTo: string;
  deadline: string;
  priority: ActionPriority;
  status: ActionStatus;
  sourceSentence?: string;
  confirmed?: boolean;
}

export interface MeetingRecord {
  id: string;
  ownerId: string;
  title: string;
  meetingDate: string;
  duration: string;
  participants: string;
  mainTopic: string;
  detectedLanguage: string;
  outputLanguage: OutputLanguage;
  shortSummary: string;
  transcript: string;
  discussionPoints: string[];
  keyDecisions: string[];
  unresolvedQuestions: string[];
  importantDates: string[];
  actionItems: ActionItem[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TranscribeResponse {
  success: true;
  transcript: string;
  language: string;
}

export interface RecapResult {
  emailSubject: string;
  emailBody: string;
  chatRecap: string;
  outputLanguage: OutputLanguage;
  tone: 'professional' | 'concise' | 'friendly';
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ChevronDown,
  FileAudio,
  FileText,
  History,
  LayoutDashboard,
  ListChecks,
  Loader2,
  LogOut,
  Mic,
  Search,
  Settings,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import { AccountView } from './components/AccountView';
import { AuthScreen, VerifyEmailScreen } from './components/AuthScreen';
import { DashboardView } from './components/DashboardView';
import { MeetingDetail } from './components/MeetingDetail';
import { TaskReviewView } from './components/TaskReviewView';
import { TextSummarizeView } from './components/TextSummarizeView';
import { summarizeTranscript, transcribeAudioFile } from './lib/api';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import {
  INPUT_LANGUAGES,
  OUTPUT_LANGUAGES,
  type ActionItem,
  type ActionStatus,
  type InputLanguage,
  type MeetingRecord,
  type OutputLanguage,
  type SummaryLength,
} from './types';

type ViewMode = 'dashboard' | 'audio' | 'text' | 'history' | 'actions' | 'account' | 'detail';

const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXTS = ['.mp3', '.wav', '.m4a', '.mp4', '.webm'];

function formatSeconds(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${rand}`;
}

function sanitizeStringList(arr: unknown, maxItems = 30, maxLen = 1000): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    .slice(0, maxItems)
    .map((v) => v.trim().slice(0, maxLen));
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authEmailVerified, setAuthEmailVerified] = useState(false);
  const [profileDisplayName, setProfileDisplayName] = useState('');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [meetingsLoading, setMeetingsLoading] = useState(false);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>('dashboard');

  // Audio upload & recording state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Transcription & summarization state
  const [inputLanguage, setInputLanguage] = useState<InputLanguage>('Auto Detect Language');
  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>('English');
  const [audioSummaryLength, setAudioSummaryLength] = useState<SummaryLength>('detailed');
  const [meetingTitle, setMeetingTitle] = useState('');
  const [transcript, setTranscript] = useState('');
  const [detectedLanguage, setDetectedLanguage] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [textSummarizing, setTextSummarizing] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [textError, setTextError] = useState('');
  const [workspaceNotice, setWorkspaceNotice] = useState('');

  // History search filter
  const [historySearch, setHistorySearch] = useState('');

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthEmailVerified(Boolean(nextUser?.emailVerified));
      setProfileDisplayName(nextUser?.displayName || '');
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (
        accountMenuRef.current &&
        !accountMenuRef.current.contains(event.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    return () => {
      if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, [audioPreviewUrl]);

  const loadUserData = useCallback(async (currentUser: User) => {
    setMeetingsLoading(true);
    try {
      const userRef = doc(db, 'users', currentUser.uid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        const defaultName = (currentUser.displayName || 'MinuteWise User').slice(0, 120);
        await setDoc(userRef, {
          uid: currentUser.uid,
          email: (currentUser.email || '').slice(0, 254),
          displayName: defaultName,
          preferredOutputLanguage: 'English',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setProfileDisplayName(defaultName);
      } else {
        const data = userSnap.data();
        if (typeof data.displayName === 'string' && data.displayName.trim()) {
          setProfileDisplayName(data.displayName.trim());
        }
        const pref = data.preferredOutputLanguage;
        if (OUTPUT_LANGUAGES.includes(pref as OutputLanguage)) {
          setOutputLanguage(pref as OutputLanguage);
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `users/${currentUser.uid}`);
    }

    try {
      const q = query(
        collection(db, 'meetings'),
        where('ownerId', '==', currentUser.uid),
        limit(30),
      );
      const snap = await getDocs(q);
      const rows: MeetingRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: String(data.id || d.id),
          ownerId: String(data.ownerId || currentUser.uid),
          title: String(data.title || 'Untitled Meeting'),
          meetingDate: String(data.meetingDate || 'Not specified'),
          duration: String(data.duration || 'Not specified'),
          participants: String(data.participants || 'Not specified'),
          mainTopic: String(data.mainTopic || 'Not specified'),
          detectedLanguage: String(data.detectedLanguage || 'Auto-detected'),
          outputLanguage: OUTPUT_LANGUAGES.includes(data.outputLanguage as OutputLanguage)
            ? (data.outputLanguage as OutputLanguage)
            : 'English',
          shortSummary: String(data.shortSummary || ''),
          transcript: String(data.transcript || ''),
          discussionPoints: sanitizeStringList(data.discussionPoints),
          keyDecisions: sanitizeStringList(data.keyDecisions),
          unresolvedQuestions: sanitizeStringList(data.unresolvedQuestions),
          importantDates: sanitizeStringList(data.importantDates),
          actionItems: Array.isArray(data.actionItems)
            ? (data.actionItems as ActionItem[])
            : [],
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        };
      });
      setMeetings(rows);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'meetings');
    } finally {
      setMeetingsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user || !authEmailVerified) {
      setMeetings([]);
      return;
    }
    void loadUserData(user);
  }, [authReady, user, authEmailVerified, loadUserData]);

  const handleAuthSuccess = (nextUser: User) => {
    setUser(nextUser);
    setAuthEmailVerified(Boolean(nextUser.emailVerified));
    setProfileDisplayName(nextUser.displayName || '');
    setView('dashboard');
  };

  const handleRefreshVerified = async (): Promise<boolean> => {
    if (!user) return false;
    await user.reload();
    const refreshed = auth.currentUser;
    if (!refreshed) return false;
    if (refreshed.emailVerified) {
      await refreshed.getIdToken(true);
    }
    setUser(refreshed);
    setAuthEmailVerified(Boolean(refreshed.emailVerified));
    setProfileDisplayName(refreshed.displayName || '');
    return Boolean(refreshed.emailVerified);
  };

  const handleSignOut = async () => {
    setAccountMenuOpen(false);
    await signOut(auth);
    setSelectedMeetingId(null);
    setView('dashboard');
  };

  const handleSavePreferences = async (patch: {
    displayName: string;
    preferredOutputLanguage: OutputLanguage;
  }) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: patch.displayName,
        preferredOutputLanguage: patch.preferredOutputLanguage,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
    }
    setProfileDisplayName(patch.displayName);
    setOutputLanguage(patch.preferredOutputLanguage);
  };

  const setAudioFile = (file: File | null) => {
    setWorkspaceError('');
    setWorkspaceNotice('');
    if (audioPreviewUrl) {
      URL.revokeObjectURL(audioPreviewUrl);
      setAudioPreviewUrl(null);
    }
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size === 0) {
      setWorkspaceError('The selected file is empty. Please choose a valid audio recording.');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      setWorkspaceError('Audio file exceeds the 20 MB limit. Please upload a smaller recording.');
      setSelectedFile(null);
      return;
    }
    const lowerName = file.name.toLowerCase();
    const hasAllowedExt = ALLOWED_EXTS.some((ext) => lowerName.endsWith(ext));
    if (!hasAllowedExt && !file.type.startsWith('audio/') && !file.type.startsWith('video/')) {
      setWorkspaceError('Unsupported file format. Please upload MP3, WAV, M4A, MP4, or WEBM.');
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
    setAudioPreviewUrl(URL.createObjectURL(file));
    if (!meetingTitle.trim()) {
      const baseTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
      setMeetingTitle(baseTitle.slice(0, 120));
    }
  };

  const startRecording = async () => {
    setWorkspaceError('');
    setWorkspaceNotice('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        const recordedFile = new File([blob], `meeting_${Date.now()}.webm`, { type: mime });
        setAudioFile(recordedFile);
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      };
      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setRecordingSeconds(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch {
      setWorkspaceError('Microphone permission was denied or no microphone is available.');
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleTranscribe = async () => {
    if (!selectedFile) {
      setWorkspaceError('Please upload or record an audio file first.');
      return;
    }
    setTranscribing(true);
    setWorkspaceError('');
    setWorkspaceNotice('');
    try {
      const result = await transcribeAudioFile(selectedFile, inputLanguage);
      setTranscript(result.transcript);
      setDetectedLanguage(result.language);
      setWorkspaceNotice(`Transcribed successfully. Detected language: ${result.language}.`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };

  const createSummaryAndSave = async (params: {
    text: string;
    inputLang: InputLanguage;
    outputLang: OutputLanguage;
    title?: string;
    duration?: string;
    summaryLength?: SummaryLength;
  }) => {
    if (!user) return;
    const summary = await summarizeTranscript({
      transcript: params.text,
      inputLanguage: params.inputLang,
      outputLanguage: params.outputLang,
      meetingTitle: params.title || undefined,
      duration: params.duration || undefined,
      summaryLength: params.summaryLength,
    });

    const meetingId = generateId('mtg');
    const actionItems: ActionItem[] = summary.actionItems.slice(0, 30).map((item, idx) => ({
      id: `task_${idx + 1}`,
      description: item.description.slice(0, 1000),
      assignedTo: (item.assignedTo || 'Not specified').slice(0, 120),
      deadline: (item.deadline || 'Not specified').slice(0, 80),
      priority: item.priority,
      status: 'Pending',
      sourceSentence: (item.sourceSentence || 'Not specified').slice(0, 500),
      confirmed: false,
    }));

    const docPayload = {
      id: meetingId,
      ownerId: user.uid,
      title: (summary.title || params.title || 'Untitled Meeting').slice(0, 200),
      meetingDate: (summary.meetingDate || 'Not specified').slice(0, 60),
      duration: (summary.duration || params.duration || 'Not specified').slice(0, 60),
      participants: (summary.participants || 'Not specified').slice(0, 1000),
      mainTopic: (summary.mainTopic || 'Not specified').slice(0, 500),
      detectedLanguage: (summary.detectedLanguage || 'Auto-detected').slice(0, 40),
      outputLanguage: params.outputLang,
      shortSummary: summary.shortSummary.slice(0, 9800),
      transcript: params.text.slice(0, 120000),
      discussionPoints: sanitizeStringList(summary.discussionPoints),
      keyDecisions: sanitizeStringList(summary.keyDecisions),
      unresolvedQuestions: sanitizeStringList(summary.unresolvedQuestions),
      importantDates: sanitizeStringList(summary.importantDates, 30, 500),
      actionItems,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'meetings', meetingId), docPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `meetings/${meetingId}`);
    }

    const savedRecord: MeetingRecord = {
      ...docPayload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setMeetings((prev) => [savedRecord, ...prev]);
    setSelectedMeetingId(meetingId);
    setView('detail');
  };

  const handleAudioSummarize = async () => {
    const trimmed = transcript.trim();
    if (trimmed.length < 10) {
      setWorkspaceError('Please transcribe audio or paste at least 10 characters of transcript.');
      return;
    }
    setSummarizing(true);
    setWorkspaceError('');
    setWorkspaceNotice('');
    try {
      await createSummaryAndSave({
        text: trimmed,
        inputLang: (detectedLanguage &&
        INPUT_LANGUAGES.includes(detectedLanguage as InputLanguage)
          ? detectedLanguage
          : inputLanguage) as InputLanguage,
        outputLang: outputLanguage,
        title: meetingTitle.trim(),
        duration: recordingSeconds > 0 ? formatSeconds(recordingSeconds) : undefined,
        summaryLength: audioSummaryLength,
      });
      setSelectedFile(null);
      if (audioPreviewUrl) {
        URL.revokeObjectURL(audioPreviewUrl);
        setAudioPreviewUrl(null);
      }
      setMeetingTitle('');
      setTranscript('');
      setDetectedLanguage('');
      setRecordingSeconds(0);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Summarization failed.');
    } finally {
      setSummarizing(false);
    }
  };

  const handleTextSummarize = async (payload: {
    title: string;
    text: string;
    inputLanguage: InputLanguage;
    outputLanguage: OutputLanguage;
    duration?: string;
    summaryLength: SummaryLength;
  }) => {
    setTextSummarizing(true);
    setTextError('');
    try {
      await createSummaryAndSave({
        text: payload.text,
        inputLang: payload.inputLanguage,
        outputLang: payload.outputLanguage,
        title: payload.title,
        duration: payload.duration,
        summaryLength: payload.summaryLength,
      });
    } catch (err) {
      setTextError(err instanceof Error ? err.message : 'Text summarization failed.');
    } finally {
      setTextSummarizing(false);
    }
  };

  const handleUpdateMeeting = async (meetingId: string, patch: Partial<MeetingRecord>) => {
    const allowedPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    const allowedKeys = [
      'title',
      'meetingDate',
      'duration',
      'participants',
      'mainTopic',
      'outputLanguage',
      'shortSummary',
      'discussionPoints',
      'keyDecisions',
      'unresolvedQuestions',
      'importantDates',
      'actionItems',
    ] as const;
    for (const key of allowedKeys) {
      if (key in patch && patch[key] !== undefined) {
        allowedPatch[key] = patch[key];
      }
    }
    try {
      await updateDoc(doc(db, 'meetings', meetingId), allowedPatch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `meetings/${meetingId}`);
    }
    setMeetings((prev) => prev.map((m) => (m.id === meetingId ? { ...m, ...patch } : m)));
  };

  const handleUpdateActionItem = async (
    meetingId: string,
    taskId: string,
    patch: Partial<
      Pick<
        ActionItem,
        'description' | 'assignedTo' | 'deadline' | 'priority' | 'status' | 'sourceSentence' | 'confirmed'
      >
    >,
  ) => {
    const target = meetings.find((m) => m.id === meetingId);
    if (!target) return;
    await handleUpdateMeeting(meetingId, {
      actionItems: target.actionItems.map((a) =>
        a.id === taskId ? { ...a, ...patch } : a,
      ),
    });
  };

  const handleUpdateActionStatus = async (
    meetingId: string,
    taskId: string,
    nextStatus: ActionStatus,
  ) => {
    await handleUpdateActionItem(meetingId, taskId, {
      status: nextStatus,
      ...(nextStatus === 'Completed' ? { confirmed: true } : {}),
    });
  };

  const handleAddActionItem = async (
    meetingId: string,
    item: Omit<ActionItem, 'id'>,
  ) => {
    const target = meetings.find((m) => m.id === meetingId);
    if (!target) return;
    const nextItem: ActionItem = {
      id: generateId('task'),
      description: item.description.slice(0, 1000),
      assignedTo: (item.assignedTo || 'Not specified').slice(0, 120),
      deadline: (item.deadline || 'Not specified').slice(0, 80),
      priority: item.priority,
      status: item.status,
      sourceSentence: (item.sourceSentence || 'Added manually').slice(0, 500),
      confirmed: true,
    };
    await handleUpdateMeeting(meetingId, {
      actionItems: [...target.actionItems, nextItem].slice(0, 30),
    });
  };

  const handleDeleteActionItem = async (meetingId: string, taskId: string) => {
    const target = meetings.find((m) => m.id === meetingId);
    if (!target) return;
    await handleUpdateMeeting(meetingId, {
      actionItems: target.actionItems.filter((a) => a.id !== taskId),
    });
  };

  const handleBulkUpdateMeetingStatus = async (
    meetingId: string,
    nextStatus: ActionStatus,
  ) => {
    const target = meetings.find((m) => m.id === meetingId);
    if (!target) return;
    await handleUpdateMeeting(meetingId, {
      actionItems: target.actionItems.map((a) => ({
        ...a,
        status: nextStatus,
        ...(nextStatus === 'Completed' ? { confirmed: true } : {}),
      })),
    });
  };

  const handleBulkConfirmMeeting = async (meetingId: string) => {
    const target = meetings.find((m) => m.id === meetingId);
    if (!target) return;
    await handleUpdateMeeting(meetingId, {
      actionItems: target.actionItems.map((a) => ({ ...a, confirmed: true })),
    });
  };

  const handleDeleteMeeting = async (meetingId: string) => {
    try {
      await deleteDoc(doc(db, 'meetings', meetingId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `meetings/${meetingId}`);
    }
    setMeetings((prev) => prev.filter((m) => m.id !== meetingId));
    if (selectedMeetingId === meetingId) {
      setSelectedMeetingId(null);
      setView('history');
    }
  };

  const selectedMeeting = useMemo(
    () => meetings.find((m) => m.id === selectedMeetingId) || null,
    [meetings, selectedMeetingId],
  );

  const filteredMeetings = useMemo(() => {
    const term = historySearch.trim().toLowerCase();
    if (!term) return meetings;
    return meetings.filter(
      (m) =>
        m.title.toLowerCase().includes(term) ||
        m.mainTopic.toLowerCase().includes(term) ||
        m.shortSummary.toLowerCase().includes(term) ||
        m.detectedLanguage.toLowerCase().includes(term),
    );
  }, [meetings, historySearch]);

  const effectiveDisplayName = profileDisplayName || user?.displayName || 'MinuteWise User';
  const userInitial = effectiveDisplayName.trim().slice(0, 1).toUpperCase() || 'M';

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC]">
        <Loader2 className="w-6 h-6 animate-spin text-[#1D4ED8]" />
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onSignedIn={handleAuthSuccess} />;
  }

  if (!authEmailVerified) {
    return (
      <VerifyEmailScreen
        user={user}
        onRefreshVerified={handleRefreshVerified}
        onSignOut={handleSignOut}
      />
    );
  }

  const navLinks: { id: ViewMode; label: string }[] = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'audio', label: 'Audio' },
    { id: 'text', label: 'Summarize' },
    { id: 'history', label: 'History' },
    { id: 'actions', label: 'Task Review' },
  ];

  const sidebarLinks: { id: ViewMode; label: string; Icon: typeof LayoutDashboard }[] = [
    { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
    { id: 'audio', label: 'Transcribe Audio', Icon: FileAudio },
    { id: 'text', label: 'Summarize Text', Icon: FileText },
    { id: 'history', label: 'Meeting History', Icon: History },
    { id: 'actions', label: 'Task Review', Icon: ListChecks },
    { id: 'account', label: 'Account & Settings', Icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* 3-zone top bar */}
      <header className="h-16 bg-white border-b border-[#E2E8F0] px-6 flex items-center justify-between gap-8 shrink-0">
        <button
          type="button"
          onClick={() => setView('dashboard')}
          className="text-lg font-bold tracking-tight text-[#1E3A8A] whitespace-nowrap shrink-0 cursor-pointer"
        >
          MINUTEWISE AI
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#475569]">
          {navLinks.map((link) => {
            const active =
              view === link.id || (link.id === 'history' && view === 'detail');
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => setView(link.id)}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  active
                    ? 'text-[#1E3A8A] border-b-2 border-[#1D4ED8]'
                    : 'hover:text-[#0F172A]'
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>

        <div ref={accountMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setAccountMenuOpen((open) => !open)}
            className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={effectiveDisplayName}
                referrerPolicy="no-referrer"
                className="w-6 h-6 rounded-full object-cover"
              />
            ) : (
              <span className="w-6 h-6 rounded-full bg-[#1E3A8A] text-white text-xs font-semibold flex items-center justify-center">
                {userInitial}
              </span>
            )}
            <span className="hidden sm:inline text-xs font-medium text-[#0F172A] max-w-[120px] truncate">
              {effectiveDisplayName.split(' ')[0]}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
          </button>

          {accountMenuOpen && (
            <div className="absolute right-0 mt-2 w-64 bg-white border border-[#E2E8F0] rounded-xl shadow-lg py-2 z-50">
              <div className="px-4 py-2.5 border-b border-[#F1F5F9]">
                <p className="text-sm font-semibold text-[#0F172A] truncate">
                  {effectiveDisplayName}
                </p>
                <p className="text-xs text-[#64748B] truncate">{user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setView('account');
                  setAccountMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-[#334155] hover:bg-[#F8FAFC] transition-colors cursor-pointer"
              >
                <Settings className="w-4 h-4 text-[#64748B]" />
                Account &amp; Preferences
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        {/* Sidebar Menu */}
        <aside className="hidden lg:flex flex-col w-64 shrink-0 bg-white border-r border-[#E2E8F0]">
          <div className="p-4 space-y-1">
            {sidebarLinks.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  view === id
                    ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                    : 'text-[#475569] hover:bg-[#F8FAFC]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
              </button>
            ))}
          </div>

          <div className="px-4 pt-4 pb-2 text-xs font-semibold text-[#64748B] border-t border-[#E2E8F0]">
            Recent Meetings
          </div>
          <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-1">
            {meetingsLoading ? (
              <div className="px-3 py-4 text-xs text-[#64748B]">Loading history...</div>
            ) : meetings.length === 0 ? (
              <div className="px-3 py-4 text-xs text-[#64748B]">No saved meetings yet.</div>
            ) : (
              meetings.slice(0, 12).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedMeetingId(m.id);
                    setView('detail');
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                    view === 'detail' && selectedMeetingId === m.id
                      ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                      : 'text-[#334155] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <p className="text-xs font-medium truncate">{m.title}</p>
                  <p className="text-[11px] text-[#64748B] truncate mt-0.5 tabular-nums">
                    {m.detectedLanguage} · {m.meetingDate}
                  </p>
                </button>
              ))
            )}
          </div>

          <div className="p-4 border-t border-[#E2E8F0] space-y-2">
            <p className="text-xs text-[#475569] truncate">{user.email}</p>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </aside>

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 p-6 lg:p-8 max-w-6xl mx-auto w-full">
          {/* Mobile menu bar */}
          <div className="flex md:hidden items-center gap-1 p-1 bg-[#E2E8F0]/60 rounded-lg mb-6 overflow-x-auto max-w-full">
            {(['dashboard', 'audio', 'text', 'history', 'actions', 'account'] as const).map(
              (tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setView(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                    view === tab ? 'bg-white text-[#1E3A8A] shadow-sm' : 'text-[#475569]'
                  }`}
                >
                  {tab}
                </button>
              ),
            )}
          </div>

          {view === 'dashboard' && (
            <DashboardView
              userName={effectiveDisplayName}
              meetings={meetings}
              loading={meetingsLoading}
              onNavigate={(target) => setView(target)}
              onOpenMeeting={(id) => {
                setSelectedMeetingId(id);
                setView('detail');
              }}
              onUpdateActionStatus={handleUpdateActionStatus}
            />
          )}

          {view === 'text' && (
            <TextSummarizeView
              defaultOutputLanguage={outputLanguage}
              submitting={textSummarizing}
              error={textError}
              onSummarize={handleTextSummarize}
            />
          )}

          {view === 'audio' && (
            <div className="space-y-6">
              <div className="space-y-1">
                <h1 className="text-2xl font-semibold text-[#0F172A] tracking-tight">
                  Audio Transcription
                </h1>
                <p className="text-sm text-[#64748B]">
                  Upload an MP3, WAV, M4A, MP4, or WEBM recording (up to 20 MB), or record directly
                  from your microphone.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-5">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      setAudioFile(e.dataTransfer.files?.[0] || null);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
                      dragActive
                        ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                        : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#1D4ED8]'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".mp3,.wav,.m4a,.mp4,.webm,audio/*,video/mp4,video/webm"
                      className="hidden"
                      onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                    />
                    <FileAudio className="w-8 h-8 mx-auto text-[#1D4ED8] mb-3" />
                    <p className="text-sm font-medium text-[#0F172A]">
                      Drop audio file or click to browse
                    </p>
                    <p className="text-xs text-[#64748B] mt-1">
                      MP3, WAV, M4A, MP4, WEBM · Max 20 MB
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    {!isRecording ? (
                      <button
                        type="button"
                        onClick={() => {
                          setConsentChecked(false);
                          setShowConsentModal(true);
                        }}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] transition-colors cursor-pointer"
                      >
                        <Mic className="w-3.5 h-3.5" />
                        Record microphone
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={stopRecording}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#DC2626] text-white hover:bg-[#B91C1C] transition-colors cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5" />
                        Stop recording ({formatSeconds(recordingSeconds)})
                      </button>
                    )}

                    {selectedFile && (
                      <button
                        type="button"
                        onClick={() => setAudioFile(null)}
                        className="text-xs text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
                      >
                        Remove file
                      </button>
                    )}
                  </div>

                  <p className="text-[11px] leading-relaxed text-[#64748B]">
                    Privacy note: Raw audio is processed in memory for transcription only, is never
                    saved to the database, and is cleared automatically once the summary is saved.
                  </p>

                  {showConsentModal && (
                    <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 space-y-3">
                      <div className="flex items-start gap-2.5">
                        <ShieldCheck className="w-4 h-4 text-[#1D4ED8] shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-[#1E3A8A]">
                            Recording Consent Required
                          </p>
                          <p className="text-xs text-[#334155] leading-relaxed">
                            Before starting the microphone, please confirm that all meeting
                            participants have been informed and agree to be recorded. Audio is
                            never permanently stored.
                          </p>
                        </div>
                      </div>
                      <label className="flex items-start gap-2 text-xs text-[#0F172A] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={consentChecked}
                          onChange={(e) => setConsentChecked(e.target.checked)}
                          className="mt-0.5 rounded border-[#94A3B8] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                        />
                        <span>All participants consent to this meeting being recorded.</span>
                      </label>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowConsentModal(false)}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={!consentChecked}
                          onClick={() => {
                            setShowConsentModal(false);
                            void startRecording();
                          }}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] cursor-pointer disabled:opacity-50"
                        >
                          Confirm &amp; Start Recording
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedFile && (
                    <div className="space-y-2 pt-3 border-t border-[#E2E8F0]">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#0F172A] truncate">
                          {selectedFile.name}
                        </span>
                        <span className="text-[#64748B] whitespace-nowrap tabular-nums">
                          {formatFileSize(selectedFile.size)}
                        </span>
                      </div>
                      {audioPreviewUrl && (
                        <audio controls src={audioPreviewUrl} className="w-full h-10" />
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-[#334155]">Audio Language</span>
                      <select
                        value={inputLanguage}
                        onChange={(e) => setInputLanguage(e.target.value as InputLanguage)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      >
                        {INPUT_LANGUAGES.map((lang) => (
                          <option key={lang} value={lang}>
                            {lang}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-[#334155]">Summary Language</span>
                      <select
                        value={outputLanguage}
                        onChange={(e) => setOutputLanguage(e.target.value as OutputLanguage)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      >
                        {OUTPUT_LANGUAGES.map((lang) => (
                          <option key={lang} value={lang}>
                            {lang}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={transcribing || !selectedFile}
                    onClick={handleTranscribe}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {transcribing && <Loader2 className="w-4 h-4 animate-spin" />}
                    {transcribing ? 'Transcribing audio...' : 'Transcribe Audio'}
                  </button>
                </div>

                <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-[#0F172A]">Transcript</h2>
                    {detectedLanguage && (
                      <span className="text-xs text-[#1E3A8A]">
                        Detected: {detectedLanguage}
                      </span>
                    )}
                  </div>

                  {workspaceError && (
                    <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3">
                      {workspaceError}
                    </div>
                  )}

                  {workspaceNotice && (
                    <div className="text-sm text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg px-4 py-3">
                      {workspaceNotice}
                    </div>
                  )}

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[#334155]">
                      Meeting Title (optional)
                    </span>
                    <input
                      type="text"
                      value={meetingTitle}
                      onChange={(e) => setMeetingTitle(e.target.value)}
                      placeholder="Weekly product sync"
                      className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[#334155]">
                      Transcript text (auto-filled after transcription or editable)
                    </span>
                    <textarea
                      value={transcript}
                      onChange={(e) => setTranscript(e.target.value)}
                      rows={11}
                      placeholder="Upload an audio file and click Transcribe Audio..."
                      className="w-full px-3.5 py-3 text-sm leading-relaxed rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </label>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs text-[#64748B] tabular-nums">
                        {transcript.length.toLocaleString()} characters
                      </span>
                      <label className="inline-flex items-center gap-2 text-xs text-[#334155]">
                        <span>Summary detail:</span>
                        <select
                          value={audioSummaryLength}
                          onChange={(e) => setAudioSummaryLength(e.target.value as SummaryLength)}
                          className="px-2.5 py-1.5 text-xs rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        >
                          <option value="detailed">Detailed (50–100 lines for long transcripts)</option>
                          <option value="standard">Standard (2–5 sentences)</option>
                        </select>
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={summarizing || transcript.trim().length < 10}
                      onClick={handleAudioSummarize}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#102A5C] text-white hover:bg-[#1E3A8A] transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {summarizing && <Loader2 className="w-4 h-4 animate-spin" />}
                      {summarizing ? 'Generating summary...' : 'Generate Summary & Save'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {view === 'detail' && selectedMeeting && (
            <MeetingDetail
              meeting={selectedMeeting}
              onUpdateMeeting={handleUpdateMeeting}
              onDeleteMeeting={handleDeleteMeeting}
              onOpenTaskReview={() => setView('actions')}
            />
          )}

          {view === 'history' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-semibold text-[#0F172A] tracking-tight">
                    Meeting History
                  </h1>
                  <p className="text-sm text-[#64748B] tabular-nums">
                    {meetings.length} saved {meetings.length === 1 ? 'meeting' : 'meetings'}
                  </p>
                </div>
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Search meetings..."
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
              </div>

              {meetingsLoading ? (
                <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center text-sm text-[#64748B]">
                  Loading your meetings...
                </div>
              ) : filteredMeetings.length === 0 ? (
                <div className="bg-white border border-[#E2E8F0] rounded-xl p-12 text-center space-y-4">
                  <p className="text-sm text-[#475569]">
                    {historySearch.trim()
                      ? 'No meetings match your search.'
                      : 'You have no saved meetings yet. Transcribe audio or summarize notes to get started.'}
                  </p>
                  {!historySearch.trim() && (
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setView('text')}
                        className="px-4 py-2 text-sm font-medium rounded-lg border border-[#CBD5E1] text-[#1E3A8A] hover:bg-[#EFF6FF] cursor-pointer"
                      >
                        Summarize Text
                      </button>
                      <button
                        type="button"
                        onClick={() => setView('audio')}
                        className="px-4 py-2 text-sm font-medium rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] cursor-pointer"
                      >
                        Transcribe Audio
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-white border border-[#E2E8F0] rounded-xl divide-y divide-[#E2E8F0]">
                  {filteredMeetings.map((m) => (
                    <div
                      key={m.id}
                      className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#F8FAFC] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMeetingId(m.id);
                          setView('detail');
                        }}
                        className="text-left min-w-0 flex-1 space-y-1 cursor-pointer"
                      >
                        <h2 className="text-base font-semibold text-[#0F172A] truncate">
                          {m.title}
                        </h2>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
                          <span className="tabular-nums">{m.meetingDate}</span>
                          <span aria-hidden="true">·</span>
                          <span>{m.detectedLanguage}</span>
                          <span aria-hidden="true">/</span>
                          <span>{m.outputLanguage}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{m.actionItems.length} tasks</span>
                        </div>
                        <p className="text-sm text-[#475569] line-clamp-2">{m.shortSummary}</p>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteMeeting(m.id)}
                        aria-label={`Delete ${m.title}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#FECACA] text-[#B91C1C] bg-white hover:bg-[#FEF2F2] transition-colors shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {view === 'actions' && (
            <TaskReviewView
              meetings={meetings}
              onOpenMeeting={(id) => {
                setSelectedMeetingId(id);
                setView('detail');
              }}
              onUpdateActionItem={handleUpdateActionItem}
              onAddActionItem={handleAddActionItem}
              onDeleteActionItem={handleDeleteActionItem}
              onBulkUpdateMeetingStatus={handleBulkUpdateMeetingStatus}
              onBulkConfirmMeeting={handleBulkConfirmMeeting}
            />
          )}

          {view === 'account' && (
            <AccountView
              user={user}
              displayName={effectiveDisplayName}
              preferredOutputLanguage={outputLanguage}
              meetingCount={meetings.length}
              onSavePreferences={handleSavePreferences}
              onSignOut={handleSignOut}
            />
          )}
        </main>
      </div>
    </div>
  );
}

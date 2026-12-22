import { useRef, useState } from 'react';
import { FileText, Loader2, Upload } from 'lucide-react';
import {
  INPUT_LANGUAGES,
  OUTPUT_LANGUAGES,
  type InputLanguage,
  type OutputLanguage,
  type SummaryLength,
} from '../types';

interface TextSummarizeViewProps {
  defaultOutputLanguage: OutputLanguage;
  submitting: boolean;
  error: string;
  onSummarize: (payload: {
    title: string;
    text: string;
    inputLanguage: InputLanguage;
    outputLanguage: OutputLanguage;
    duration?: string;
    summaryLength: SummaryLength;
  }) => Promise<void>;
}

const SAMPLE_NOTES = `Meeting: Q1 Mobile Launch Readiness
Date: January 15, 2027
Participants: Priya Nair, Daniel Kim, Sofia Patel, Arjun Rao

Priya opened the meeting by reviewing the beta test feedback. Crash-free sessions reached 99.4%, but onboarding step three has a noticeable drop-off when users skip calendar sync.
Daniel confirmed the backend API migration is complete and staging latency is stable. He will finish the rate-limit documentation by January 18, 2027.
Sofia recommended adding a one-tap skip button and clearer privacy copy on the onboarding screen. The team agreed to ship that change before the public launch.
Arjun will coordinate final QA regression testing on Android and iOS starting January 20, 2027, with the go/no-go decision scheduled for January 22, 2027.
Open question: Should we enable push notifications by default or prompt users after their first summary? Priya will review analytics and share a recommendation on Thursday.`;

export function TextSummarizeView({
  defaultOutputLanguage,
  submitting,
  error,
  onSummarize,
}: TextSummarizeViewProps) {
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState('');
  const [inputLanguage, setInputLanguage] = useState<InputLanguage>('Auto Detect Language');
  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>(defaultOutputLanguage);
  const [summaryLength, setSummaryLength] = useState<SummaryLength>('detailed');
  const [text, setText] = useState('');
  const [fileError, setFileError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;

  const handleLoadTextFile = async (file: File | null) => {
    setFileError('');
    if (!file) return;
    if (file.size === 0) {
      setFileError('The selected text file is empty.');
      return;
    }
    if (file.size > 512 * 1024) {
      setFileError('Text file exceeds the 512 KB limit.');
      return;
    }
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.txt') && !lower.endsWith('.md') && !file.type.startsWith('text/')) {
      setFileError('Please select a plain text (.txt or .md) file.');
      return;
    }
    try {
      const content = await file.text();
      setText(content.slice(0, 120000));
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120));
      }
    } catch {
      setFileError('Could not read the selected file.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim().length < 10) return;
    await onSummarize({
      title: title.trim(),
      text: text.trim(),
      inputLanguage,
      outputLanguage,
      duration: duration.trim() || undefined,
      summaryLength,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-[#0F172A] tracking-tight">
            Text Summarization
          </h1>
          <p className="text-sm text-[#64748B]">
            Paste meeting notes, chat threads, or transcripts—or import a `.txt` / `.md` file—to
            generate a structured summary and action items.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            className="hidden"
            onChange={(e) => void handleLoadTextFile(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] bg-white text-[#1E3A8A] hover:bg-[#EFF6FF] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import .txt / .md
          </button>
          <button
            type="button"
            onClick={() => {
              setTitle('Q1 Mobile Launch Readiness');
              setText(SAMPLE_NOTES);
              setFileError('');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Insert sample notes
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-5"
      >
        {(error || fileError) && (
          <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3">
            {fileError || error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="block space-y-1.5 lg:col-span-2">
            <span className="text-xs font-medium text-[#334155]">Title (optional)</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Quarterly roadmap review"
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-[#334155]">Input Language</span>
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

        <label className="block space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#334155]">Text or Meeting Notes</span>
            <span className="text-xs text-[#64748B] tabular-nums">
              {wordCount.toLocaleString()} words · {text.length.toLocaleString()} / 120,000 characters
            </span>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 120000))}
            rows={14}
            placeholder="Paste your meeting notes, transcript, email thread, or discussion text here..."
            className="w-full px-4 py-3 text-sm leading-relaxed rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
        </label>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-[#475569]">
              <span>Summary detail:</span>
              <select
                value={summaryLength}
                onChange={(e) => setSummaryLength(e.target.value as SummaryLength)}
                className="px-2.5 py-1.5 text-xs rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              >
                <option value="detailed">Detailed (50–100 lines for long text)</option>
                <option value="standard">Standard (2–5 sentences)</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-[#475569]">
              <span>Duration (optional):</span>
              <input
                type="text"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                placeholder="30 min"
                className="w-28 px-2.5 py-1.5 text-xs rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </label>
            {text && (
              <button
                type="button"
                onClick={() => setText('')}
                className="text-xs text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || text.trim().length < 10}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer disabled:opacity-50"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {submitting ? 'Summarizing & saving...' : 'Summarize & Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

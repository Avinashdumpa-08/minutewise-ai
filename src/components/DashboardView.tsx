import { useMemo } from 'react';
import { ArrowRight, FileAudio, FileText, History } from 'lucide-react';
import type { ActionStatus, MeetingRecord } from '../types';

interface DashboardViewProps {
  userName: string;
  meetings: MeetingRecord[];
  loading: boolean;
  onNavigate: (view: 'audio' | 'text' | 'history' | 'actions') => void;
  onOpenMeeting: (meetingId: string) => void;
  onUpdateActionStatus: (meetingId: string, taskId: string, status: ActionStatus) => Promise<void>;
}

export function DashboardView({
  userName,
  meetings,
  loading,
  onNavigate,
  onOpenMeeting,
  onUpdateActionStatus,
}: DashboardViewProps) {
  const stats = useMemo(() => {
    let totalTasks = 0;
    let pendingTasks = 0;
    let inProgressTasks = 0;
    let completedTasks = 0;
    let totalDecisions = 0;
    const langCounts = new Map<string, number>();

    for (const m of meetings) {
      totalDecisions += m.keyDecisions.length;
      const lang = m.detectedLanguage || 'Auto-detected';
      langCounts.set(lang, (langCounts.get(lang) || 0) + 1);
      for (const a of m.actionItems) {
        totalTasks += 1;
        if (a.status === 'Completed') completedTasks += 1;
        else if (a.status === 'In Progress') inProgressTasks += 1;
        else pendingTasks += 1;
      }
    }

    const languages = Array.from(langCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    const priorityTasks = meetings
      .flatMap((m) =>
        m.actionItems
          .filter((a) => a.status !== 'Completed')
          .map((a) => ({ ...a, meetingId: m.id, meetingTitle: m.title })),
      )
      .sort((a, b) => {
        const rank = { High: 0, Medium: 1, Low: 2 };
        return rank[a.priority] - rank[b.priority];
      })
      .slice(0, 6);

    return {
      totalMeetings: meetings.length,
      totalTasks,
      pendingTasks,
      inProgressTasks,
      completedTasks,
      totalDecisions,
      languages,
      priorityTasks,
    };
  }, [meetings]);

  const firstName = userName.split(' ')[0] || 'there';

  return (
    <div className="space-y-6">
      {/* Greeting & Quick Actions */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-[#0F172A] tracking-tight">
            Welcome back, {firstName}
          </h1>
          <p className="text-sm text-[#64748B]">
            Overview of your saved meetings, decisions, and upcoming action items.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('text')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] bg-white text-[#1E3A8A] hover:bg-[#EFF6FF] transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Summarize Text
          </button>
          <button
            type="button"
            onClick={() => onNavigate('audio')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileAudio className="w-3.5 h-3.5" />
            Transcribe Audio
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-[#64748B]">Saved Meetings</p>
          <p className="text-3xl font-semibold text-[#0F172A] tabular-nums">
            {loading ? '—' : stats.totalMeetings}
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-[#64748B]">Key Decisions</p>
          <p className="text-3xl font-semibold text-[#1E3A8A] tabular-nums">
            {loading ? '—' : stats.totalDecisions}
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-[#64748B]">Open Action Items</p>
          <p className="text-3xl font-semibold text-[#0F172A] tabular-nums">
            {loading ? '—' : stats.pendingTasks + stats.inProgressTasks}
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-[#64748B]">Completed Tasks</p>
          <p className="text-3xl font-semibold text-[#0F172A] tabular-nums">
            {loading ? '—' : stats.completedTasks}
          </p>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Recent Meetings */}
        <section className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-[#0F172A]">Recent Meetings</h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap cursor-pointer"
            >
              View all
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-sm text-[#64748B]">Loading your meetings...</div>
          ) : meetings.length === 0 ? (
            <div className="p-10 text-center space-y-4">
              <History className="w-7 h-7 text-[#94A3B8] mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-[#0F172A]">No meetings saved yet</p>
                <p className="text-xs text-[#64748B] max-w-sm mx-auto">
                  Start by transcribing an audio recording or pasting meeting notes into Text
                  Summarization.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('text')}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#1E3A8A] hover:bg-[#EFF6FF] cursor-pointer"
                >
                  Summarize Text
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('audio')}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] cursor-pointer"
                >
                  Upload Audio
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {meetings.slice(0, 5).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onOpenMeeting(m.id)}
                  className="w-full text-left px-6 py-4 hover:bg-[#F8FAFC] transition-colors space-y-1 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-[#0F172A] truncate">{m.title}</span>
                    <span className="text-xs text-[#64748B] whitespace-nowrap tabular-nums shrink-0">
                      {m.meetingDate}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B]">
                    {m.detectedLanguage} / {m.outputLanguage} · {m.keyDecisions.length} decisions ·{' '}
                    {m.actionItems.length} tasks
                  </p>
                  <p className="text-sm text-[#475569] line-clamp-1">{m.shortSummary}</p>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Right Column: Priority Tasks + Language Breakdown */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
              <h2 className="text-sm font-semibold text-[#0F172A]">Task Progress</h2>
              <button
                type="button"
                onClick={() => onNavigate('actions')}
                className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap cursor-pointer"
              >
                Task Review
              </button>
            </div>
            <div className="p-6 space-y-4">
              {stats.totalTasks === 0 ? (
                <p className="text-xs text-[#64748B]">
                  Tasks extracted from your summaries will appear here.
                </p>
              ) : (
                <>
                  {(
                    [
                      ['Pending', stats.pendingTasks, 'bg-[#94A3B8]'],
                      ['In Progress', stats.inProgressTasks, 'bg-[#2563EB]'],
                      ['Completed', stats.completedTasks, 'bg-[#102A5C]'],
                    ] as const
                  ).map(([label, count, color]) => {
                    const pct = Math.round((count / stats.totalTasks) * 100);
                    return (
                      <div key={label} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[#334155]">{label}</span>
                          <span className="text-[#64748B] tabular-nums">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#F1F5F9] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${color} transition-all duration-200`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </section>

          <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
              <h2 className="text-sm font-semibold text-[#0F172A]">Open Action Items</h2>
              {stats.priorityTasks.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('actions')}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap cursor-pointer"
                >
                  Review all
                </button>
              )}
            </div>
            {stats.priorityTasks.length === 0 ? (
              <div className="p-6 text-xs text-[#64748B]">
                No open tasks right now.
              </div>
            ) : (
              <div className="divide-y divide-[#F1F5F9]">
                {stats.priorityTasks.map((task) => (
                  <div key={`${task.meetingId}_${task.id}`} className="px-6 py-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm text-[#0F172A] leading-snug">{task.description}</p>
                        <p className="text-xs text-[#64748B] mt-0.5 truncate">
                          {task.priority} · {task.assignedTo} · {task.deadline}
                        </p>
                      </div>
                      <select
                        value={task.status}
                        aria-label={`Update status for ${task.description}`}
                        onChange={(e) =>
                          void onUpdateActionStatus(
                            task.meetingId,
                            task.id,
                            e.target.value as ActionStatus,
                          )
                        }
                        className="px-2 py-1 text-xs rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] shrink-0"
                      >
                        <option value="Pending">Pending</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Completed">Completed</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {stats.languages.length > 0 && (
            <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-[#E2E8F0]">
                <h2 className="text-sm font-semibold text-[#0F172A]">Languages Detected</h2>
              </div>
              <div className="p-6 space-y-3">
                {stats.languages.map(([lang, count]) => {
                  const pct = Math.round((count / stats.totalMeetings) * 100);
                  return (
                    <div key={lang} className="flex items-center justify-between gap-4 text-xs">
                      <span className="font-medium text-[#334155] truncate">{lang}</span>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="w-24 h-1.5 rounded-full bg-[#F1F5F9] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#1D4ED8]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[#64748B] tabular-nums w-8 text-right">{count}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

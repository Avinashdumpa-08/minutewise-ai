import { useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  ListChecks,
  Pencil,
  Play,
  Plus,
  Quote,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { exportAllTasksAsCalendarIcs, exportTaskAsCalendarIcs } from '../lib/exports';
import type { ActionItem, ActionPriority, ActionStatus, MeetingRecord } from '../types';

type ReviewMode = 'review' | 'table';
type StatusFilter = 'Open' | 'Draft' | 'All' | ActionStatus;

interface EnrichedTask extends ActionItem {
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
}

interface TaskReviewViewProps {
  meetings: MeetingRecord[];
  onOpenMeeting: (meetingId: string) => void;
  onUpdateActionItem: (
    meetingId: string,
    taskId: string,
    patch: Partial<
      Pick<
        ActionItem,
        'description' | 'assignedTo' | 'deadline' | 'priority' | 'status' | 'sourceSentence' | 'confirmed'
      >
    >,
  ) => Promise<void>;
  onAddActionItem: (
    meetingId: string,
    item: Omit<ActionItem, 'id'>,
  ) => Promise<void>;
  onDeleteActionItem: (meetingId: string, taskId: string) => Promise<void>;
  onBulkUpdateMeetingStatus: (meetingId: string, status: ActionStatus) => Promise<void>;
  onBulkConfirmMeeting: (meetingId: string) => Promise<void>;
}

const PRIORITY_RANK: Record<ActionPriority, number> = {
  High: 0,
  Medium: 1,
  Low: 2,
};

const PRIORITY_BADGE: Record<ActionPriority, string> = {
  High: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
  Medium: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]',
  Low: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
};

const STATUS_BADGE: Record<ActionStatus, string> = {
  Pending: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
  'In Progress': 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  Completed: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]',
};

export function TaskReviewView({
  meetings,
  onOpenMeeting,
  onUpdateActionItem,
  onAddActionItem,
  onDeleteActionItem,
  onBulkUpdateMeetingStatus,
  onBulkConfirmMeeting,
}: TaskReviewViewProps) {
  const [mode, setMode] = useState<ReviewMode>('review');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Open');
  const [priorityFilter, setPriorityFilter] = useState<'All' | ActionPriority>('All');
  const [meetingFilter, setMeetingFilter] = useState<string>('All');
  const [search, setSearch] = useState('');

  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  // Inline edit state for focused task
  const [editing, setEditing] = useState(false);
  const [editDesc, setEditDesc] = useState('');
  const [editOwner, setEditOwner] = useState('');
  const [editDeadline, setEditDeadline] = useState('');
  const [editPriority, setEditPriority] = useState<ActionPriority>('Medium');
  const [editQuote, setEditQuote] = useState('');

  // Add task form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newMeetingId, setNewMeetingId] = useState(meetings[0]?.id || '');
  const [newDesc, setNewDesc] = useState('');
  const [newOwner, setNewOwner] = useState('');
  const [newDeadline, setNewDeadline] = useState('');
  const [newPriority, setNewPriority] = useState<ActionPriority>('Medium');
  const [newQuote, setNewQuote] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!newMeetingId && meetings.length > 0) {
      setNewMeetingId(meetings[0].id);
    }
  }, [meetings, newMeetingId]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 2600);
  };

  const allTasks = useMemo<EnrichedTask[]>(() => {
    const list: EnrichedTask[] = [];
    for (const m of meetings) {
      for (const a of m.actionItems) {
        list.push({
          ...a,
          meetingId: m.id,
          meetingTitle: m.title,
          meetingDate: m.meetingDate,
        });
      }
    }
    return list.sort((a, b) => {
      const statusRank = { 'In Progress': 0, Pending: 1, Completed: 2 };
      if (statusRank[a.status] !== statusRank[b.status]) {
        return statusRank[a.status] - statusRank[b.status];
      }
      if (Boolean(a.confirmed === false) !== Boolean(b.confirmed === false)) {
        return a.confirmed === false ? -1 : 1;
      }
      return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    });
  }, [meetings]);

  const stats = useMemo(() => {
    let pending = 0;
    let inProgress = 0;
    let completed = 0;
    let drafts = 0;
    for (const t of allTasks) {
      if (t.confirmed === false) drafts += 1;
      if (t.status === 'Completed') completed += 1;
      else if (t.status === 'In Progress') inProgress += 1;
      else pending += 1;
    }
    const total = allTasks.length;
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, pending, inProgress, completed, drafts, open: pending + inProgress, pct };
  }, [allTasks]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTasks.filter((t) => {
      if (statusFilter === 'Open' && t.status === 'Completed') return false;
      if (statusFilter === 'Draft' && t.confirmed !== false) return false;
      if (
        statusFilter !== 'Open' &&
        statusFilter !== 'Draft' &&
        statusFilter !== 'All' &&
        t.status !== statusFilter
      ) {
        return false;
      }
      if (priorityFilter !== 'All' && t.priority !== priorityFilter) return false;
      if (meetingFilter !== 'All' && t.meetingId !== meetingFilter) return false;
      if (
        q &&
        !t.description.toLowerCase().includes(q) &&
        !t.assignedTo.toLowerCase().includes(q) &&
        !t.meetingTitle.toLowerCase().includes(q) &&
        !(t.sourceSentence || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allTasks, statusFilter, priorityFilter, meetingFilter, search]);

  const taskKey = (t: EnrichedTask) => `${t.meetingId}::${t.id}`;

  const focusedIndex = useMemo(() => {
    if (filteredTasks.length === 0) return -1;
    if (!focusedKey) return 0;
    const idx = filteredTasks.findIndex((t) => taskKey(t) === focusedKey);
    return idx >= 0 ? idx : 0;
  }, [filteredTasks, focusedKey]);

  const focusedTask = focusedIndex >= 0 ? filteredTasks[focusedIndex] : null;

  useEffect(() => {
    if (focusedTask) {
      setEditDesc(focusedTask.description);
      setEditOwner(focusedTask.assignedTo);
      setEditDeadline(focusedTask.deadline);
      setEditPriority(focusedTask.priority);
      setEditQuote(
        focusedTask.sourceSentence && focusedTask.sourceSentence !== 'Not specified'
          ? focusedTask.sourceSentence
          : '',
      );
    }
    setEditing(false);
  }, [focusedTask?.meetingId, focusedTask?.id]);

  const handleStatusUpdate = async (task: EnrichedTask, nextStatus: ActionStatus) => {
    const key = taskKey(task);
    setBusyKey(key);
    setError('');
    try {
      if (
        focusedTask &&
        taskKey(focusedTask) === key &&
        statusFilter === 'Open' &&
        nextStatus === 'Completed'
      ) {
        const nextTask = filteredTasks[focusedIndex + 1] || filteredTasks[focusedIndex - 1] || null;
        setFocusedKey(nextTask ? taskKey(nextTask) : null);
      }
      await onUpdateActionItem(task.meetingId, task.id, {
        status: nextStatus,
        ...(nextStatus === 'Completed' ? { confirmed: true } : {}),
      });
      showToast(
        nextStatus === 'Completed'
          ? 'Task confirmed and marked completed.'
          : nextStatus === 'In Progress'
            ? 'Task moved to In Progress.'
            : 'Task moved back to Pending.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update task status.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmTask = async (task: EnrichedTask) => {
    const key = taskKey(task);
    setBusyKey(key);
    setError('');
    try {
      await onUpdateActionItem(task.meetingId, task.id, { confirmed: true });
      showToast('Draft task confirmed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm task.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!focusedTask) return;
    const trimmedDesc = editDesc.trim();
    if (!trimmedDesc) {
      setError('Task description cannot be empty.');
      return;
    }
    setBusyKey(taskKey(focusedTask));
    setError('');
    try {
      await onUpdateActionItem(focusedTask.meetingId, focusedTask.id, {
        description: trimmedDesc.slice(0, 1000),
        assignedTo: (editOwner.trim() || 'Not specified').slice(0, 120),
        deadline: (editDeadline.trim() || 'Not specified').slice(0, 80),
        priority: editPriority,
        sourceSentence: (editQuote.trim() || 'Not specified').slice(0, 500),
        confirmed: true,
      });
      setEditing(false);
      showToast('Task updated and confirmed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save task edits.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteTask = async (task: EnrichedTask) => {
    setBusyKey(taskKey(task));
    setError('');
    try {
      await onDeleteActionItem(task.meetingId, task.id);
      if (focusedKey === taskKey(task)) {
        setFocusedKey(null);
      }
      showToast('Task removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete task.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetMeeting = meetings.find((m) => m.id === newMeetingId);
    if (!targetMeeting) {
      setError('Please select a meeting first.');
      return;
    }
    if (targetMeeting.actionItems.length >= 30) {
      setError('This meeting already has the maximum of 30 action items.');
      return;
    }
    const trimmedDesc = newDesc.trim();
    if (!trimmedDesc) {
      setError('Please enter a task description.');
      return;
    }
    setAdding(true);
    setError('');
    try {
      await onAddActionItem(targetMeeting.id, {
        description: trimmedDesc.slice(0, 1000),
        assignedTo: (newOwner.trim() || 'Not specified').slice(0, 120),
        deadline: (newDeadline.trim() || 'Not specified').slice(0, 80),
        priority: newPriority,
        status: 'Pending',
        sourceSentence: (newQuote.trim() || 'Added manually').slice(0, 500),
        confirmed: true,
      });
      setNewDesc('');
      setNewOwner('');
      setNewDeadline('');
      setNewQuote('');
      setNewPriority('Medium');
      setShowAddForm(false);
      showToast('Action item added.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add task.');
    } finally {
      setAdding(false);
    }
  };

  const handleCompleteMeetingAll = async (meetingId: string) => {
    setBusyKey(`bulk::${meetingId}`);
    setError('');
    try {
      await onBulkUpdateMeetingStatus(meetingId, 'Completed');
      showToast('All tasks in selected meeting marked completed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update meeting tasks.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmMeetingAll = async (meetingId: string) => {
    setBusyKey(`confirm::${meetingId}`);
    setError('');
    try {
      await onBulkConfirmMeeting(meetingId);
      showToast('All draft tasks in selected meeting confirmed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm draft tasks.');
    } finally {
      setBusyKey(null);
    }
  };

  const selectedMeetingForBulk =
    meetingFilter !== 'All' ? meetings.find((m) => m.id === meetingFilter) : null;
  const bulkHasOpenTasks = Boolean(
    selectedMeetingForBulk?.actionItems.some((a) => a.status !== 'Completed'),
  );
  const bulkHasDraftTasks = Boolean(
    selectedMeetingForBulk?.actionItems.some((a) => a.confirmed === false),
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-[#0F172A] tracking-tight">
            Task Review &amp; Action Items
          </h1>
          <p className="text-sm text-[#64748B]">
            Verify AI-extracted draft tasks against their exact transcript quote, assign missing
            owners, download calendar reminders, and mark items complete.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex p-1 bg-[#E2E8F0]/70 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('review')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'review' ? 'bg-white text-[#1E3A8A] shadow-sm' : 'text-[#475569]'
              }`}
            >
              Task Review
            </button>
            <button
              type="button"
              onClick={() => setMode('table')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'table' ? 'bg-white text-[#1E3A8A] shadow-sm' : 'text-[#475569]'
              }`}
            >
              All Tasks Table
            </button>
          </div>

          {filteredTasks.length > 0 && (
            <button
              type="button"
              onClick={() =>
                exportAllTasksAsCalendarIcs(
                  filteredTasks.map((task) => ({ task, meetingTitle: task.meetingTitle })),
                  'minutewise_task_reminders',
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] bg-white text-[#1E3A8A] hover:bg-[#EFF6FF] transition-colors cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              Export (.ics)
            </button>
          )}

          {meetings.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add task
            </button>
          )}
        </div>
      </div>

      {/* Progress & KPI Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div>
            <p className="text-xs font-medium text-[#64748B]">Total Tasks</p>
            <p className="text-2xl font-semibold text-[#0F172A] tabular-nums">{stats.total}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-[#64748B]">Draft (Unconfirmed)</p>
            <p className="text-2xl font-semibold text-[#B45309] tabular-nums">{stats.drafts}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-[#64748B]">Pending</p>
            <p className="text-2xl font-semibold text-[#475569] tabular-nums">{stats.pending}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-[#64748B]">In Progress</p>
            <p className="text-2xl font-semibold text-[#1D4ED8] tabular-nums">{stats.inProgress}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-[#64748B]">Completed</p>
            <p className="text-2xl font-semibold text-[#047857] tabular-nums">{stats.completed}</p>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[#334155]">Overall Completion</span>
            <span className="font-semibold text-[#1E3A8A] tabular-nums">{stats.pct}%</span>
          </div>
          <div className="h-2.5 rounded-full bg-[#F1F5F9] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#1D4ED8] transition-all duration-300"
              style={{ width: `${stats.pct}%` }}
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      {toast && (
        <div className="inline-flex items-center gap-2 text-sm text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-4 py-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {toast}
        </div>
      )}

      {/* Optional Add Task Form */}
      {showAddForm && meetings.length > 0 && (
        <form
          onSubmit={handleAddTask}
          className="bg-white border border-[#BFDBFE] rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#1E3A8A]">New Action Item</h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-[#64748B] hover:text-[#0F172A] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#334155]">Task Description</span>
              <input
                type="text"
                required
                maxLength={1000}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Send final seminar slides to team"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#334155]">Meeting</span>
              <select
                value={newMeetingId}
                onChange={(e) => setNewMeetingId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              >
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#334155]">Owner</span>
              <input
                type="text"
                maxLength={120}
                value={newOwner}
                onChange={(e) => setNewOwner(e.target.value)}
                placeholder="Not specified"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#334155]">Deadline</span>
              <input
                type="text"
                maxLength={80}
                value={newDeadline}
                onChange={(e) => setNewDeadline(e.target.value)}
                placeholder="Friday, Dec 26"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#334155]">Priority</span>
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as ActionPriority)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              >
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#334155]">Transcript Quote (optional)</span>
              <input
                type="text"
                maxLength={500}
                value={newQuote}
                onChange={(e) => setNewQuote(e.target.value)}
                placeholder="Exact line from meeting"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={adding}
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer disabled:opacity-60"
            >
              {adding ? 'Saving...' : 'Save confirmed task'}
            </button>
          </div>
        </form>
      )}

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks, owners, or quotes..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          aria-label="Filter by status"
          className="px-3 py-2 text-xs rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A]"
        >
          <option value="Open">Open (Pending &amp; In Progress)</option>
          <option value="Draft">Draft (Needs confirmation)</option>
          <option value="All">All statuses</option>
          <option value="Pending">Pending only</option>
          <option value="In Progress">In Progress only</option>
          <option value="Completed">Completed only</option>
        </select>

        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as 'All' | ActionPriority)}
          aria-label="Filter by priority"
          className="px-3 py-2 text-xs rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A]"
        >
          <option value="All">All priorities</option>
          <option value="High">High</option>
          <option value="Medium">Medium</option>
          <option value="Low">Low</option>
        </select>

        <select
          value={meetingFilter}
          onChange={(e) => setMeetingFilter(e.target.value)}
          aria-label="Filter by meeting"
          className="px-3 py-2 text-xs rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] max-w-[220px]"
        >
          <option value="All">All meetings</option>
          {meetings.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title}
            </option>
          ))}
        </select>

        {bulkHasDraftTasks && selectedMeetingForBulk && (
          <button
            type="button"
            disabled={busyKey === `confirm::${selectedMeetingForBulk.id}`}
            onClick={() => void handleConfirmMeetingAll(selectedMeetingForBulk.id)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7] transition-colors cursor-pointer disabled:opacity-60"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Confirm all drafts
          </button>
        )}

        {bulkHasOpenTasks && selectedMeetingForBulk && (
          <button
            type="button"
            disabled={busyKey === `bulk::${selectedMeetingForBulk.id}`}
            onClick={() => void handleCompleteMeetingAll(selectedMeetingForBulk.id)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5] transition-colors cursor-pointer disabled:opacity-60"
          >
            <Check className="w-3.5 h-3.5" />
            Complete all in meeting
          </button>
        )}
      </div>

      {/* Mode 1: Guided Task Review */}
      {mode === 'review' ? (
        filteredTasks.length === 0 ? (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-[#ECFDF5] text-[#047857] flex items-center justify-center mx-auto">
              {statusFilter === 'Open' && stats.total > 0 ? (
                <CheckCircle2 className="w-6 h-6" />
              ) : (
                <ListChecks className="w-6 h-6 text-[#1D4ED8]" />
              )}
            </div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              {statusFilter === 'Open' && stats.total > 0
                ? 'All open tasks are completed!'
                : statusFilter === 'Draft'
                  ? 'All tasks are confirmed!'
                  : 'No tasks match your filters'}
            </h2>
            <p className="text-sm text-[#64748B] max-w-sm mx-auto">
              {statusFilter === 'Open' && stats.total > 0
                ? 'Every action item from your meetings has been reviewed and completed.'
                : 'Summarize a meeting or switch status filter to see more tasks.'}
            </p>
            {statusFilter !== 'All' && stats.total > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('All')}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] cursor-pointer"
              >
                Show all tasks ({stats.total})
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Focused Review Card */}
            {focusedTask && (
              <section className="bg-white border border-[#BFDBFE] rounded-2xl shadow-sm p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[#1E3A8A] tabular-nums">
                      Reviewing {focusedIndex + 1} of {filteredTasks.length}
                    </span>
                    {focusedTask.confirmed === false ? (
                      <span className="px-2 py-0.5 font-semibold rounded border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
                        Draft · Needs confirmation
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 font-medium rounded border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                        Confirmed
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 font-medium rounded border ${PRIORITY_BADGE[focusedTask.priority]}`}
                    >
                      {focusedTask.priority}
                    </span>
                    <span
                      className={`px-2 py-0.5 font-medium rounded border ${STATUS_BADGE[focusedTask.status]}`}
                    >
                      {focusedTask.status}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={focusedIndex <= 0}
                      onClick={() => {
                        const prev = filteredTasks[focusedIndex - 1];
                        if (prev) setFocusedKey(taskKey(prev));
                      }}
                      aria-label="Previous task"
                      className="p-1.5 rounded-lg border border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={focusedIndex >= filteredTasks.length - 1}
                      onClick={() => {
                        const next = filteredTasks[focusedIndex + 1];
                        if (next) setFocusedKey(taskKey(next));
                      }}
                      aria-label="Next task"
                      className="p-1.5 rounded-lg border border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {editing ? (
                  <form onSubmit={handleSaveEdit} className="space-y-4">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-[#334155]">Task Description</span>
                      <textarea
                        rows={2}
                        required
                        maxLength={1000}
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD5E1] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[#334155]">Assigned To</span>
                        <input
                          type="text"
                          maxLength={120}
                          value={editOwner}
                          onChange={(e) => setEditOwner(e.target.value)}
                          placeholder="Not specified"
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[#334155]">Deadline</span>
                        <input
                          type="text"
                          maxLength={80}
                          value={editDeadline}
                          onChange={(e) => setEditDeadline(e.target.value)}
                          placeholder="Not specified"
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[#334155]">Priority</span>
                        <select
                          value={editPriority}
                          onChange={(e) => setEditPriority(e.target.value as ActionPriority)}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        >
                          <option value="High">High</option>
                          <option value="Medium">Medium</option>
                          <option value="Low">Low</option>
                        </select>
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-[#334155]">
                        Transcript Evidence Quote
                      </span>
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={editQuote}
                        onChange={(e) => setEditQuote(e.target.value)}
                        placeholder="Exact sentence from the meeting transcript..."
                        className="w-full px-3.5 py-2 text-xs rounded-lg border border-[#CBD5E1] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </label>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditing(false)}
                        className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busyKey === taskKey(focusedTask)}
                        className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] cursor-pointer disabled:opacity-60"
                      >
                        Save &amp; confirm
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-2.5">
                      <h2 className="text-lg sm:text-xl font-semibold text-[#0F172A] leading-snug">
                        {focusedTask.description}
                      </h2>

                      {focusedTask.sourceSentence &&
                        focusedTask.sourceSentence !== 'Not specified' && (
                          <div className="flex items-start gap-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] px-3.5 py-2.5">
                            <Quote className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0 mt-0.5" />
                            <div className="space-y-0.5 min-w-0">
                              <p className="text-[11px] font-semibold text-[#475569]">
                                Transcript evidence
                              </p>
                              <p className="text-xs text-[#334155] italic leading-relaxed">
                                &ldquo;{focusedTask.sourceSentence}&rdquo;
                              </p>
                            </div>
                          </div>
                        )}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#475569]">
                        <span
                          className={
                            focusedTask.assignedTo === 'Not specified' ? 'text-[#B45309]' : ''
                          }
                        >
                          Owner:{' '}
                          <strong
                            className={
                              focusedTask.assignedTo === 'Not specified'
                                ? 'text-[#B45309]'
                                : 'text-[#0F172A]'
                            }
                          >
                            {focusedTask.assignedTo}
                          </strong>
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="w-3.5 h-3.5 text-[#64748B]" />
                          Due:{' '}
                          <strong
                            className={
                              focusedTask.deadline === 'Not specified'
                                ? 'text-[#B45309]'
                                : 'text-[#0F172A]'
                            }
                          >
                            {focusedTask.deadline}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenMeeting(focusedTask.meetingId)}
                          className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                        >
                          {focusedTask.meetingTitle}
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F1F5F9]">
                      <div className="flex flex-wrap items-center gap-2">
                        {focusedTask.confirmed === false && (
                          <button
                            type="button"
                            disabled={busyKey === taskKey(focusedTask)}
                            onClick={() => void handleConfirmTask(focusedTask)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7] transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Confirm task
                          </button>
                        )}
                        {focusedTask.status !== 'Completed' && (
                          <button
                            type="button"
                            disabled={busyKey === taskKey(focusedTask)}
                            onClick={() => void handleStatusUpdate(focusedTask, 'Completed')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Mark Completed
                          </button>
                        )}
                        {focusedTask.status === 'Pending' && (
                          <button
                            type="button"
                            disabled={busyKey === taskKey(focusedTask)}
                            onClick={() => void handleStatusUpdate(focusedTask, 'In Progress')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A] hover:bg-[#DBEAFE] transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Start
                          </button>
                        )}
                        {focusedTask.status !== 'Pending' && (
                          <button
                            type="button"
                            disabled={busyKey === taskKey(focusedTask)}
                            onClick={() => void handleStatusUpdate(focusedTask, 'Pending')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Reopen
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            exportTaskAsCalendarIcs(focusedTask, focusedTask.meetingTitle)
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] cursor-pointer"
                        >
                          <CalendarPlus className="w-3.5 h-3.5" />
                          Reminder (.ics)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditing(true)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === taskKey(focusedTask)}
                          onClick={() => void handleDeleteTask(focusedTask)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Review Queue List */}
            <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#64748B] uppercase tracking-wider">
                  Task Queue ({filteredTasks.length})
                </h3>
                <span className="text-xs text-[#64748B]">Click a task to review</span>
              </div>
              <div className="divide-y divide-[#F1F5F9]">
                {filteredTasks.map((task) => {
                  const key = taskKey(task);
                  const active = focusedTask && taskKey(focusedTask) === key;
                  const done = task.status === 'Completed';
                  const isDraft = task.confirmed === false;
                  return (
                    <div
                      key={key}
                      className={`px-5 py-3.5 flex items-start sm:items-center gap-3 transition-colors ${
                        active ? 'bg-[#EFF6FF]/60' : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={busyKey === key}
                        aria-label={
                          done
                            ? `Reopen ${task.description}`
                            : `Complete ${task.description}`
                        }
                        onClick={() =>
                          void handleStatusUpdate(task, done ? 'Pending' : 'Completed')
                        }
                        className={`mt-0.5 sm:mt-0 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          done
                            ? 'bg-[#047857] border-[#047857] text-white'
                            : 'border-[#94A3B8] bg-white hover:border-[#1D4ED8]'
                        }`}
                      >
                        {done && <Check className="w-3.5 h-3.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => setFocusedKey(key)}
                        className="flex-1 min-w-0 text-left cursor-pointer space-y-0.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <p
                            className={`text-sm leading-snug ${
                              done ? 'line-through text-[#64748B]' : 'text-[#0F172A] font-medium'
                            }`}
                          >
                            {task.description}
                          </p>
                          {isDraft && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
                              Draft
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#64748B] truncate">
                          {task.meetingTitle} · {task.assignedTo} · {task.deadline}
                        </p>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`hidden sm:inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${PRIORITY_BADGE[task.priority]}`}
                        >
                          {task.priority}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-medium rounded border ${STATUS_BADGE[task.status]}`}
                        >
                          {task.status}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )
      ) : (
        /* Mode 2: Full Table View */
        <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          {filteredTasks.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#64748B]">
              No action items match your current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-medium text-[#64748B]">
                    <th className="py-3 px-4 w-10">Done</th>
                    <th className="py-3 px-4">Task &amp; Evidence</th>
                    <th className="py-3 px-4">Meeting</th>
                    <th className="py-3 px-4 whitespace-nowrap">Owner</th>
                    <th className="py-3 px-4 whitespace-nowrap">Due</th>
                    <th className="py-3 px-4 whitespace-nowrap">Priority</th>
                    <th className="py-3 px-4 whitespace-nowrap">Status</th>
                    <th className="py-3 px-4 whitespace-nowrap text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-sm">
                  {filteredTasks.map((item) => {
                    const key = taskKey(item);
                    const done = item.status === 'Completed';
                    const isDraft = item.confirmed === false;
                    const hasQuote =
                      item.sourceSentence && item.sourceSentence !== 'Not specified';
                    return (
                      <tr key={key} className="hover:bg-[#F8FAFC] transition-colors">
                        <td className="py-3 px-4 align-top">
                          <button
                            type="button"
                            disabled={busyKey === key}
                            aria-label={done ? 'Reopen task' : 'Complete task'}
                            onClick={() =>
                              void handleStatusUpdate(item, done ? 'Pending' : 'Completed')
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
                        <td className="py-3 px-4 space-y-1">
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
                          </div>
                          {hasQuote && (
                            <p className="text-xs text-[#64748B] italic line-clamp-2 border-l-2 border-[#CBD5E1] pl-2">
                              &ldquo;{item.sourceSentence}&rdquo;
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top">
                          <button
                            type="button"
                            onClick={() => onOpenMeeting(item.meetingId)}
                            className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                          >
                            {item.meetingTitle}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-[#475569] whitespace-nowrap align-top">
                          {item.assignedTo}
                        </td>
                        <td className="py-3 px-4 text-[#475569] whitespace-nowrap tabular-nums align-top">
                          {item.deadline}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <span
                            className={`px-2 py-0.5 text-xs font-medium rounded border ${PRIORITY_BADGE[item.priority]}`}
                          >
                            {item.priority}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <select
                            value={item.status}
                            disabled={busyKey === key}
                            onChange={(e) =>
                              void handleStatusUpdate(item, e.target.value as ActionStatus)
                            }
                            className="px-2.5 py-1.5 text-xs rounded-md border border-[#CBD5E1] bg-white text-[#0F172A]"
                          >
                            <option value="Pending">Pending</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Completed">Completed</option>
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap align-top">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => exportTaskAsCalendarIcs(item, item.meetingTitle)}
                              title="Download calendar reminder (.ics)"
                              className="p-1.5 rounded-md border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] cursor-pointer"
                            >
                              <CalendarPlus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFocusedKey(key);
                                setMode('review');
                              }}
                              className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                            >
                              Review
                            </button>
                          </div>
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
    </div>
  );
}

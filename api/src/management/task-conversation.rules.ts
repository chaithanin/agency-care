/**
 * The task as one place to talk about it (owner, 2026-12-05: "click on the task and it will open
 * it and we can add updates or chat with seller", "seller needs to get ringing notification",
 * "the history of the task, when it was updated, who changed what").
 *
 * Three questions, answered here so the page and the notifications agree:
 *
 *   - who a message is FOR. The people named with @ first. Otherwise, a message from somebody who is
 *     not on the task is for the people on it; a message from somebody on it is for whoever gave it
 *     out. The author is never one of them.
 *   - who still owes an answer. A person a message was for, who has written nothing in the thread
 *     since. Writing anything answers: the rule cannot read whether a reply is a good one, and
 *     "still waiting" on somebody who did reply would be a lie on their record.
 *   - what each line of the task's history says, in words, with the status as people say it.
 */

export interface TalkLine {
  authorId: string;
  createdAt: Date;
  reminder?: boolean;
  mentionIds?: string[] | null;
}

/** The people a message is for, in the order above. User ids. */
export function addresseesOf(line: Pick<TalkLine, 'authorId' | 'mentionIds'>, onTask: string[], givenBy: string | null): string[] {
  const named = (line.mentionIds ?? []).filter(Boolean);
  const base = named.length
    ? named
    : onTask.includes(line.authorId)
      ? (givenBy ? [givenBy] : [])
      : onTask;
  return [...new Set(base)].filter((id) => id !== line.authorId);
}

/**
 * Who has not answered yet, and since when (the first message they did not answer).
 * `lines` in any order; a closed task owes nobody anything.
 */
export function waitingForReply(
  lines: TalkLine[],
  onTask: string[],
  givenBy: string | null,
  closed = false,
): Array<{ userId: string; since: Date }> {
  if (closed) return [];
  const sorted = [...lines].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const owed = new Map<string, Date>();
  for (const line of sorted) {
    owed.delete(line.authorId); // writing anything answers
    for (const who of addresseesOf(line, onTask, givenBy)) {
      if (!owed.has(who)) owed.set(who, new Date(line.createdAt));
    }
  }
  return [...owed].map(([userId, since]) => ({ userId, since }));
}

/** How many times somebody had to chase the task: the Remind button, not ordinary comments. */
export function followUpCount(lines: Array<Pick<TalkLine, 'reminder'>>): number {
  return lines.filter((l) => l.reminder).length;
}

const STATUS_WORDS: Record<string, string> = {
  pending: 'Assigned', in_progress: 'Working on it', waiting: 'Waiting', submitted: 'Sent for approval',
  done: 'Done', cancelled: 'Cancelled', overdue: 'Overdue',
};
const FIELD_WORDS: Record<string, string> = {
  status: 'Status', dueDate: 'Due date', dueTime: 'Time', title: 'Title', description: 'Description', priority: 'Priority',
  customerName: 'Customer', tag: 'Type', reason: 'Reason', assignedToId: 'Responsible person',
  assigneeIds: 'People on the task', visibility: 'Who can see it',
};

const shown = (field: string, v: unknown): string => {
  if (v === null || v === undefined || v === '') return 'empty';
  if (field === 'status') return STATUS_WORDS[String(v)] ?? String(v);
  if (field === 'visibility') return v === 'private' ? 'Only me and my manager' : 'All managers';
  if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? 'person' : 'people'}`;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
};

/**
 * One line of a task's history, from its audit row. `people` turns employee ids (who it was given
 * to) into names; an id it does not know stays out rather than showing a raw id.
 */
export function describeTaskEvent(
  action: string,
  meta: Record<string, unknown> | null | undefined,
  people: Map<string, string> = new Map(),
): string {
  const m = (meta ?? {}) as Record<string, unknown>;
  if (action === 'create') return 'Created the task';
  if (action === 'approve') return 'Approved the task';
  if (typeof m.note === 'string' && m.note.trim()) {
    const n = m.note.trim();
    const why = typeof m.reason === 'string' && m.reason.trim() ? `: ${m.reason.trim()}` : '';
    return n.charAt(0).toUpperCase() + n.slice(1) + why;
  }
  const changes = Array.isArray(m.changes) ? (m.changes as unknown[]).map(String) : [];
  const before = (m.before && typeof m.before === 'object' ? m.before : {}) as Record<string, unknown>;
  const after = (m.after && typeof m.after === 'object' ? m.after : {}) as Record<string, unknown>;
  if (changes.length) {
    const parts = changes.map((f) => {
      const label = FIELD_WORDS[f] ?? f.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
      if (f === 'description') return 'Edited the description';
      // the completion report written with a Done (task/task-completion.rules.ts): what it says. A line
      // of before 2026-12-29 kept only its result, which reads the same way.
      if (f === 'completion') return `Wrote the completion report: ${shown(f, after[f])}`;
      if (f === 'assignedToId') {
        const to = people.get(String(after[f] ?? ''));
        return to ? `Gave it to ${to}` : 'Changed the responsible person';
      }
      if (f === 'assigneeIds') {
        const names = (Array.isArray(after[f]) ? (after[f] as unknown[]) : []).map((id) => people.get(String(id))).filter(Boolean);
        return names.length ? `People on the task: ${names.join(', ')}` : 'Changed the people on the task';
      }
      if (f in before || f in after) return `${label}: ${shown(f, before[f])} → ${shown(f, after[f])}`;
      return `Changed ${label.toLowerCase()}`;
    });
    return parts.join(' · ');
  }
  if (typeof m.reason === 'string' && m.reason.trim()) return `Sent back: ${m.reason.trim()}`;
  return action === 'update' ? 'Updated the task' : action.charAt(0).toUpperCase() + action.slice(1).replace(/_/g, ' ');
}

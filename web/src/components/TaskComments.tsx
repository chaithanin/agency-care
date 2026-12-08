import RecordChat from './RecordChat';

/**
 * Talking about a task (owner, 2026-11-17: "allow me to communicate with seller on his task and
 * send reminder to him").
 *
 * Since 2026-12-08 this is the chat every record has (RecordChat). A task made on an activity shows the
 * activity's own conversation, so what the manager writes on the activity is on the seller's task too.
 *
 * ── Why a reminder is written into the thread ──
 *
 * A nudge that is only sent is invisible afterwards. The next person who wonders sends another
 * one, and the assignee has no way to show they already answered. So Remind writes a line here,
 * marked as a reminder, and notifies — one action, one visible record.
 */
export default function TaskComments({ taskId, canRemind, assigneeName, onChanged, people }: {
  taskId: string;
  /** False once the task is closed — there is nothing left to ask for. */
  canRemind: boolean;
  assigneeName?: string | null;
  onChanged?: () => void;
  /** The people on the task (user ids), offered first when tagging. */
  people?: { id: string; name: string | null }[];
}) {
  return <RecordChat type="task" id={taskId} to={assigneeName} remind={canRemind} people={people} onChanged={onChanged} />;
}

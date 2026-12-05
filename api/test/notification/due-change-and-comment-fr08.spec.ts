/**
 * FR08 — the two triggers nobody was told about.
 *
 * FR08 asks for notifications on "assignment, due date changes, mentions and replies". Three of
 * the four halves were already built and this adds the two that were missing in a way a person
 * would notice:
 *
 *   - **Due date changes.** The overdue jobs read `dueDate` at run time, so FR08's "rescheduling
 *     changes future reminders" already held. But a manager could pull a deadline forward a week
 *     and the person who has to do the work found out when the LATE reminder arrived.
 *   - **Replies.** A comment on a purchase request reached nobody at all: it went into the thread
 *     and the activity log, and the people who needed it had to happen to open the PR again.
 *
 * Mentions are NOT here, and that is deliberate: there is no @mention anywhere in the app - no
 * picker, no parsing, no stored mention - so "notify on mentions" is a mention FEATURE first and a
 * notification second. Shipping a notification for something nobody can write would be a
 * switch in Settings that can never fire.
 *
 * The thing these tests mostly guard is the quiet failure mode: announcing a change nobody made.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  dayOf, dueChangeBody, dueChangeRecipients, dueChangeTitle, dueDateChanged,
} from '../../src/task/due-change.rules';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('FR08 · did the deadline actually move', () => {
  it('re-saving the same day is not a change, whatever the time of day', () => {
    expect(dueDateChanged(new Date('2026-10-20T00:00:00Z'), new Date('2026-10-20T17:45:00Z'))).toBe(false);
  });

  it('re-saving the same day is not a change when one side is a string', () => {
    expect(dueDateChanged(new Date('2026-10-20T00:00:00Z'), '2026-10-20')).toBe(false);
  });

  it('moving the day is a change', () => {
    expect(dueDateChanged(new Date('2026-10-20T00:00:00Z'), new Date('2026-10-21T00:00:00Z'))).toBe(true);
  });

  it('setting a first due date is a change', () => {
    expect(dueDateChanged(null, new Date('2026-10-20T00:00:00Z'))).toBe(true);
  });

  it('clearing one is a change', () => {
    expect(dueDateChanged(new Date('2026-10-20T00:00:00Z'), null)).toBe(true);
  });

  it('no date either side is not a change', () => {
    expect(dueDateChanged(null, undefined)).toBe(false);
  });

  it('an unparseable date is treated as no date, not as a change to itself', () => {
    expect(dayOf('not a date')).toBeNull();
    expect(dueDateChanged('not a date', null)).toBe(false);
  });
});

describe('FR08 · who hears that it moved', () => {
  const task = { assignedToId: 'e-owner', assigneeIds: ['e-owner', 'e-helper'] };

  it('everybody responsible', () => {
    expect(dueChangeRecipients(task, 'e-manager').sort()).toEqual(['e-helper', 'e-owner']);
  });

  it('not the person who moved it', () => {
    expect(dueChangeRecipients(task, 'e-owner')).toEqual(['e-helper']);
  });

  it('nobody twice, although the owner is always in the list as well', () => {
    const r = dueChangeRecipients({ assignedToId: 'e1', assigneeIds: ['e1', 'e1'] }, null);
    expect(r).toEqual(['e1']);
  });

  it('nobody at all when the only person responsible is the one who moved it', () => {
    expect(dueChangeRecipients({ assignedToId: 'e1', assigneeIds: ['e1'] }, 'e1')).toEqual([]);
  });
});

describe('FR08 · what the message says', () => {
  it('both dates, so the reader does not have to look it up', () => {
    const body = dueChangeBody({ title: 'Call the agency', before: '2026-10-20', after: '2026-10-27' });
    expect(body).toContain('2026-10-20');
    expect(body).toContain('2026-10-27');
  });

  it('says when it got sooner, which is the part that matters', () => {
    expect(dueChangeBody({ title: 'T', before: '2026-10-27', after: '2026-10-20' })).toContain('sooner');
    expect(dueChangeBody({ title: 'T', before: '2026-10-20', after: '2026-10-27' })).not.toContain('sooner');
  });

  it('reads correctly when a first date is set, and when one is removed', () => {
    expect(dueChangeBody({ title: 'T', before: null, after: '2026-10-20' })).toContain('A due date was set');
    expect(dueChangeBody({ title: 'T', before: '2026-10-20', after: null })).toContain('removed');
  });

  it('names who moved it when that is known, and says nothing odd when it is not', () => {
    expect(dueChangeBody({ title: 'T', before: '2026-10-20', after: '2026-10-21', byName: 'Anna Chen' })).toContain('by Anna Chen');
    expect(dueChangeBody({ title: 'T', before: '2026-10-20', after: '2026-10-21' })).not.toContain('by ');
  });

  it('always carries the task title', () => {
    expect(dueChangeBody({ title: 'Call the agency', before: null, after: null })).toContain('Call the agency');
  });
});

describe('FR08 · both notifications are registered, so both have a switch', () => {
  const byKey = new Map(NOTIFICATIONS.map((n) => [n.key, n]));

  it('the due-date change is keyed and in-app only', () => {
    const def = byKey.get('task_due_changed');
    expect(def).toBeDefined();
    expect(def!.channels).toEqual(['In-app']);
  });

  it('the PR comment is keyed', () => {
    expect(byKey.get('pr_comment')).toBeDefined();
  });

  it('neither is silent by default, since both are news a person asked to be told', () => {
    for (const k of ['task_due_changed', 'pr_comment']) {
      expect(byKey.get(k)!.defaultOn).not.toBe(false);
    }
  });
});

describe('FR08 · the wiring', () => {
  const task = SRC('task', 'task.service.ts');
  const pr = SRC('pr', 'pr.service.ts');

  it('the task update only notifies when the day really changed', () => {
    expect(task).toContain('dueDateChanged(task.dueDate, updated.dueDate)');
    // and only when the field was actually sent, so an unrelated edit says nothing
    expect(task).toContain('dto.dueDate !== undefined && dueDateChanged(');
  });

  it('the task notification goes through the keyed path', () => {
    expect(task).toContain("createInAppFor('task_due_changed'");
  });

  it('a failed notification never fails the edit', () => {
    const i = task.indexOf('notifyDueChange(task, updated, user)');
    expect(task.slice(i, i + 80)).toContain('.catch(() => {})');
  });

  it('the PR comment notifies, and excludes the commenter', () => {
    expect(pr).toContain("this.outbox.emit('pr_comment'");
    const i = pr.indexOf('notifyComment(prId: string');
    expect(pr.slice(i, i + 900)).toContain('actorUserId');
    expect(pr.slice(i, i + 900)).toContain('recipients(');
  });

  it('a failed comment notification never loses the comment', () => {
    const i = pr.indexOf('this.notifyComment(prId, userId, message)');
    expect(pr.slice(i, i + 60)).toContain('.catch(() => {})');
  });
});

describe('FR08 · mentions: registered only where they exist', () => {
  // Until 2026-12-05 the app had no mentions and this asserted that none was registered. The task
  // conversation gained @ (owner, 2026-12-05), so the claim is now narrower: the ONE mention
  // notification is that one, and something really sends it.
  it('the only mention notification is the task @, and the task conversation sends it', () => {
    expect(NOTIFICATIONS.map((n) => n.key).filter((k) => /mention/.test(k))).toEqual(['task_mention']);
    expect(SRC('management', 'management.service.ts')).toContain(".createInAppFor('task_mention', userId,");
  });
});

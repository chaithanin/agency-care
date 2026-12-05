import { readFileSync } from 'fs';
import { join } from 'path';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

/**
 * Comment on a feed item, and the person whose work it is finds out (2026-11-10).
 *
 * Owner: "Activity Feed เพิ่มเติมสามารถ คลิกคอมเม้น แล้วไปแจ้งเตือนเจ้าของโฟสได้", scoped in
 * conversation to BOTH the Activity Feed (new) and Announcements (comments existed and notified
 * nobody), in-app only.
 *
 * ── What is worth pinning ──────────────────────────────────────────────────
 *
 * Not "a comment saves". The point of the feature is that somebody is TOLD, and the ways that
 * silently fails are the whole risk:
 *
 *   1. Every feed prefix is handled. The feed emits eight, and a prefix the resolver forgets
 *      returns null — a comment that reaches nobody, with nothing on screen saying so.
 *   2. `Task.assignedToId` is an EMPLOYEE id, not a user id. Passing it straight to a
 *      notification addressed by user id would compile, run, and notify nobody forever.
 *   3. The send goes through `createInAppFor`, which consults the switch. `createInApp` direct
 *      would bypass the administrator's control, which this repo requires for every notification.
 *   4. Both keys exist in the registry, or the switch the gate looks up is never seeded and the
 *      Notification Center cannot show it.
 *   5. `notified` is returned AND rendered. Three ordinary cases send nothing — your own item, no
 *      owner on the record, switch off — and all three are invisible otherwise.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');

const HOME = readFileSync(repo('api', 'src', 'home', 'home.service.ts'), 'utf8');
const HOME_CODE = strip(HOME);
const ANN_CODE = strip(readFileSync(repo('api', 'src', 'announcement', 'announcement.service.ts'), 'utf8'));
const DIALOG = strip(readFileSync(repo('web', 'src', 'components', 'FeedDetailDialog.tsx'), 'utf8'));
const SCHEMA = readFileSync(repo('api', 'prisma', 'schema.prisma'), 'utf8');
const BOOT = readFileSync(repo('api', 'src', 'prisma', 'prisma.service.ts'), 'utf8');

describe('CONTROL — the files are real and comments were stripped', () => {
  it('each source still holds the declaration it is named for', () => {
    expect(HOME_CODE).toContain('private async feedOwnerUserId(');
    expect(HOME_CODE).toContain('async addFeedComment(');
    expect(ANN_CODE).toContain('async interact(');
    expect(DIALOG).toContain('function FeedComments(');
  });

  it('and prose that only ever appears in a comment is gone', () => {
    expect(HOME).toContain('A feed item is not a post');
    expect(HOME_CODE).not.toContain('A feed item is not a post');
  });
});

describe('every feed item the feed can emit has an owner rule', () => {
  /** The prefixes read out of the feed builder, not typed here — so a new kind fails this. */
  const emitted = [...new Set([...HOME.matchAll(/id: `([a-z]+)-\$\{/g)].map((m) => m[1]))].sort();

  it('CONTROL — the sweep found the prefixes, and not everything', () => {
    expect(emitted.length).toBeGreaterThanOrEqual(8);
    expect(emitted).toContain('au');
    expect(emitted).not.toContain('zzz');
  });

  it('the resolver handles each one, or returns null on purpose', () => {
    const fn = HOME_CODE.slice(
      HOME_CODE.indexOf('private async feedOwnerUserId('),
      HOME_CODE.indexOf('async feedComments('),
    );
    // `dep` is the deliberate null — a deposit carries no person on the record — so it is allowed
    // to be absent from the switch. Every other prefix must have a case.
    const missing = emitted.filter((p) => p !== 'dep' && !fn.includes(`case '${p}':`));
    expect(missing).toEqual([]);
  });

  it('a Task goes through the EMPLOYEE, because assignedToId is not a user id', () => {
    // The one place the obvious field is the wrong type. `assignedTo: { select: { userId } }`
    // is the hop; `assignedToId: true` would compile and notify nobody, forever.
    const fn = HOME_CODE.slice(HOME_CODE.indexOf("case 'task':"), HOME_CODE.indexOf("case 'ann':"));
    expect(fn).toContain('assignedTo: { select: { userId: true } }');
    expect(fn).not.toContain('assignedToId: true');
  });

  it('CONTROL — and the schema still says that is the right shape', () => {
    // If Task.assignedToId ever becomes a User id, the hop above is wrong and this says so.
    const task = /model Task \{[\s\S]*?\n\}/.exec(SCHEMA)?.[0] ?? '';
    expect(task).toMatch(/assignedTo\s+Employee\s+@relation/);
    const emp = /model Employee \{[\s\S]*?\n\}/.exec(SCHEMA)?.[0] ?? '';
    expect(emp).toMatch(/userId\s+String\?/); // nullable: someone may have no login at all
  });
});

describe('the notification is gated, addressed and honest', () => {
  it('it goes through createInAppFor, not createInApp', () => {
    const fn = HOME_CODE.slice(HOME_CODE.indexOf('async addFeedComment('));
    expect(fn).toContain("this.notif.createInAppFor(\n        'feed_comment',");
    expect(fn).not.toMatch(/this\.notif\.createInApp\(/);
  });

  it('you are never notified about your own activity', () => {
    const fn = HOME_CODE.slice(HOME_CODE.indexOf('async addFeedComment('));
    expect(fn).toContain('if (ownerId && ownerId !== user.id)');
  });

  it('and whether anyone was told comes back to the caller', () => {
    const fn = HOME_CODE.slice(HOME_CODE.indexOf('async addFeedComment('));
    expect(fn).toContain('notified = !!sent');
    // 2026-12-05: and how many of the others already in the conversation were told
    expect(fn).toContain('return { id: row.id, notified, others }');
  });

  it('an announcement comment now tells its author — it used to tell nobody', () => {
    const fn = ANN_CODE.slice(ANN_CODE.indexOf('async interact('));
    expect(fn).toContain("if (kind === 'comment')");
    expect(fn).toContain("'announcement_comment',");
    expect(fn).toContain('a.authorId !== user.id');
    expect(fn).toContain('return { ok: true, active: true, notified }');
  });

  it('both switch keys are in the registry, in-app only', () => {
    for (const key of ['feed_comment', 'announcement_comment']) {
      const def = NOTIFICATIONS.find((n) => n.key === key);
      expect(def).toBeDefined();
      expect(def!.channels).toEqual(['In-app']);
    }
  });

  it('CONTROL — the registry lookup is real, not matching anything', () => {
    expect(NOTIFICATIONS.find((n) => n.key === 'zzz-not-a-key')).toBeUndefined();
    expect(NOTIFICATIONS.length).toBeGreaterThan(30);
  });
});

describe('the screen says which of the two happened', () => {
  it('both outcomes have their own wording', () => {
    expect(DIALOG).toContain('the owner of this activity has been notified');
    expect(DIALOG).toContain('Nobody was notified');
  });

  it('and the wording for "nobody" names the reasons rather than just failing', () => {
    // "Could not notify" would read as a fault. All three causes are ordinary.
    expect(DIALOG).toContain('your own activity');
    expect(DIALOG).toContain('no owner on record');
    expect(DIALOG).toContain('switched off');
  });

  it('the comments block is RENDERED in the dialog, not merely defined', () => {
    expect(DIALOG).toContain('<FeedComments feedId={feedId} />');
  });
});

describe('the table is created at boot, the way this repo does migrations', () => {
  it('prisma.service creates it, because `prisma migrate` is not used here', () => {
    expect(BOOT).toContain('CREATE TABLE IF NOT EXISTS "feed_comments"');
    expect(BOOT).toContain('Feed comments table ready');
  });

  it('with the index every read needs', () => {
    // Every read is "this item's comments, oldest first". Without it, opening one feed item
    // scans every comment ever written.
    expect(BOOT).toContain('"feed_comments_feed_created_idx" ON "feed_comments"("feed_id", "created_at")');
  });

  it('and the model matches that table', () => {
    const model = /model FeedComment \{[\s\S]*?\n\}/.exec(SCHEMA)?.[0] ?? '';
    expect(model).toContain('@@map("feed_comments")');
    expect(model).toContain('@@index([feedId, createdAt])');
    // Not a foreign key on purpose — a feed item is a view over eight tables.
    expect(model).toContain('feedId    String   @map("feed_id")');
  });
});

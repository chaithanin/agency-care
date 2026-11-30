import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AnnouncementService, ANN_MODERATOR_ROLES } from '../../src/announcement/announcement.service';

/**
 * The author edits their own announcement after it has gone out (owner, 2026-11-30).
 *
 * Owner: "the person who made the announcement needs to be able to edit the announcement — edit or
 * add something or add attached files — even after we upload the announcement."
 *
 * ── What was wrong ─────────────────────────────────────────────────────────
 *
 * PATCH /announcements/:id existed but the page had no way to reach it, and its rule was "any
 * Manager / HR / Marketing / Admin account" — so anybody in those roles could rewrite anybody's
 * post, while an author whose role had changed could not touch their own. The create dialog's
 * file picker also REPLACED the list with the latest pick, so adding a file to a post would have
 * dropped the ones it already had.
 *
 * ── What these prove ───────────────────────────────────────────────────────
 *
 *   1. The author may edit (text, files added and removed); Admin / IT may edit anyone's; every
 *      other account gets a 403 — including Managers, who could before.
 *   2. An edit sends nothing: the in-app / LINE "New Announcement" path is not called (with a
 *      control that the same spies DO fire on publish, so a silent spy cannot pass this).
 *   3. An edit writes the announcement row only: reads, acknowledgements, likes, comments and
 *      downloads are in tables an edit never touches (any call to them fails the test).
 *   4. The audit row names the fields that changed, before and after, and the files added/removed.
 *   5. The web page shows Edit only to those the server allows, saves with PATCH (never /publish),
 *      appends files, and dates "Edited" from editedAt in Bangkok time.
 */

const PUBLISHED_AT = new Date('2026-11-29T02:00:00.000Z');

function make(over: Record<string, unknown> = {}) {
  let row: Record<string, any> = {
    id: 'a1', title: 'Old title', category: 'company_news', summary: 'Old summary', content: '<p>Body</p>',
    coverImage: null, attachments: [{ url: 'https://files/f1.pdf', name: 'f1.pdf' }], linkUrl: null,
    audienceType: 'all', audienceRoles: [], audienceTeamIds: [], audienceUserIds: [],
    priority: 'normal', requireAck: true, isPinned: false, status: 'published',
    publishAt: PUBLISHED_AT, expiredAt: null, publishedAt: PUBLISHED_AT, authorId: 'author',
    createdAt: new Date('2026-11-29T01:00:00.000Z'), updatedAt: PUBLISHED_AT, editedAt: null, editedById: null,
    ...over,
  };
  const forbiddenCalls: string[] = [];
  /** A table an edit must never reach: any method on it is recorded and throws. */
  const untouchable = (name: string) => new Proxy({}, {
    get: (_t, m) => (..._a: unknown[]) => {
      forbiddenCalls.push(`${name}.${String(m)}`);
      throw new Error(`${name}.${String(m)} must not be called`);
    },
  });
  const updates: Record<string, any>[] = [];
  const deletes: string[] = [];
  const prisma = {
    announcement: {
      findUnique: async () => row,
      update: async ({ data }: { data: Record<string, unknown> }) => { updates.push(data); row = { ...row, ...data }; return row; },
      delete: async ({ where }: { where: { id: string } }) => { deletes.push(where.id); return row; },
    },
    announcementRead: untouchable('announcementRead'),
    announcementInteraction: untouchable('announcementInteraction'),
    user: { findMany: async () => [{ id: 'reader-1' }] },
    employee: { findFirst: async () => ({ id: 'emp-1' }) },
  };
  const audits: { userId: string; action: string; entity: string; id: string; meta: Record<string, any> }[] = [];
  const audit = { log: async (userId: string, action: string, entity: string, id: string, meta: Record<string, any>) => { audits.push({ userId, action, entity, id, meta }); } };
  const sent = { inApp: 0, line: 0 };
  const notif = { createInApp: async () => { sent.inApp++; }, createInAppFor: async () => { sent.inApp++; return true; } };
  const messaging = { notifyEmployeeCard: async () => { sent.line++; return { line: true }; } };
  const line = { buildCard: () => ({}) };
  const realtime = { emitChange: () => {} };
  const svc = new AnnouncementService(
    prisma as never, audit as never, realtime as never, notif as never, messaging as never, line as never, {} as never,
  );
  return { svc, updates, deletes, audits, sent, forbiddenCalls, row: () => row };
}

const author = { id: 'author', role: 'marketing', activeRole: 'marketing' } as never;
const admin = { id: 'boss', role: 'admin', activeRole: 'admin' } as never;
const itAsSales = { id: 'it', role: 'sales', activeRole: 'super_admin' } as never; // holds super_admin, viewing it
const manager = { id: 'mgr', role: 'manager', activeRole: 'manager' } as never;
const otherMarketing = { id: 'mk2', role: 'marketing', activeRole: 'marketing' } as never;
const sales = { id: 's1', role: 'sales', activeRole: 'sales' } as never;

describe('who may edit an announcement', () => {
  it('its author may edit it after it is published', async () => {
    const t = make();
    const out = await t.svc.update(author, 'a1', { title: 'New title', summary: 'Added a line' });
    expect(out.title).toBe('New title');
    expect(t.updates).toHaveLength(1);
    expect(t.updates[0]).toMatchObject({ title: 'New title', summary: 'Added a line', editedById: 'author' });
    expect(t.updates[0].editedAt).toBeInstanceOf(Date);
  });

  it('an administrator may edit someone else’s', async () => {
    const t = make();
    await t.svc.update(admin, 'a1', { title: 'Fixed by admin' });
    expect(t.updates[0]).toMatchObject({ title: 'Fixed by admin', editedById: 'boss' });
    expect(t.audits[0].meta.editedBy).toBe('moderator');
  });

  it('so may IT (super_admin), by either of their roles', async () => {
    const t = make();
    await t.svc.update(itAsSales, 'a1', { title: 'Fixed by IT' });
    expect(t.updates).toHaveLength(1);
  });

  it.each([
    ['a Manager who is not the author', manager],
    ['another Marketing account', otherMarketing],
    ['a salesperson', sales],
  ])('%s gets a 403 and nothing is written', async (_label, who) => {
    const t = make();
    await expect(t.svc.update(who, 'a1', { title: 'Hijacked' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.updates).toHaveLength(0);
    expect(t.audits).toHaveLength(0);
    expect(t.row().title).toBe('Old title');
  });

  it('the editors other than the author are exactly the people who may delete', async () => {
    // One rule for "may delete" and "may edit someone else's" — they cannot drift apart.
    expect([...ANN_MODERATOR_ROLES].sort()).toEqual(['admin', 'super_admin']);
    const t = make();
    await expect(t.svc.remove(manager, 'a1')).rejects.toBeInstanceOf(ForbiddenException);
    await t.svc.remove(admin, 'a1');
    expect(t.deletes).toEqual(['a1']);
  });

  it('an author who is no longer an announcement author can fix the words, not the flags', async () => {
    // Creating lets announcement authors set priority / pin / must-acknowledge; editing keeps that.
    const demoted = { id: 'author', role: 'sales', activeRole: 'sales' } as never;
    const t = make();
    await t.svc.update(demoted, 'a1', { title: 'Typo fixed' });
    expect(t.updates).toHaveLength(1);
    await expect(t.svc.update(demoted, 'a1', { isPinned: true })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(t.svc.update(demoted, 'a1', { priority: 'critical' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.updates).toHaveLength(1);
    // CONTROL — the same flag change by the author while still in an authoring role goes through
    const t2 = make();
    await t2.svc.update(author, 'a1', { isPinned: true, priority: 'important' });
    expect(t2.updates[0]).toMatchObject({ isPinned: true, priority: 'important' });
  });

  it('a blank title is refused', async () => {
    const t = make();
    await expect(t.svc.update(author, 'a1', { title: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(t.updates).toHaveLength(0);
  });
});

describe('files: add new ones, remove old ones', () => {
  it('the new list is saved and the audit names what came and went', async () => {
    const t = make();
    await t.svc.update(author, 'a1', {
      attachments: [{ url: 'https://files/f2.jpg', name: 'site-photo.jpg' }, { url: 'https://files/f3.pdf', name: 'price.pdf' }],
    });
    expect(t.updates[0].attachments).toEqual([
      { url: 'https://files/f2.jpg', name: 'site-photo.jpg' }, { url: 'https://files/f3.pdf', name: 'price.pdf' },
    ]);
    expect(t.audits[0].meta.attachmentsAdded).toEqual(['site-photo.jpg', 'price.pdf']);
    expect(t.audits[0].meta.attachmentsRemoved).toEqual(['f1.pdf']);
  });

  it('keeping the existing file and adding one keeps both', async () => {
    const t = make();
    await t.svc.update(author, 'a1', {
      attachments: [{ url: 'https://files/f1.pdf', name: 'f1.pdf' }, { url: 'https://files/f2.jpg', name: 'photo.jpg' }],
    });
    expect(t.updates[0].attachments).toHaveLength(2);
    expect(t.audits[0].meta.attachmentsAdded).toEqual(['photo.jpg']);
    expect(t.audits[0].meta.attachmentsRemoved).toEqual([]);
  });

  it('the cover image can be cleared (an empty value is stored as none)', async () => {
    const t = make({ coverImage: 'https://files/cover.jpg' });
    await t.svc.update(author, 'a1', { coverImage: '' });
    expect(t.updates[0].coverImage).toBeNull();
  });
});

describe('an edit tells nobody and keeps every counter', () => {
  it('no in-app or LINE notification is sent', async () => {
    const t = make();
    await t.svc.update(author, 'a1', { title: 'New title', content: '<p>More</p>', attachments: [] });
    expect(t.sent).toEqual({ inApp: 0, line: 0 });
  });

  it('CONTROL — the same spies do fire when a draft is published', async () => {
    const t = make({ status: 'draft', publishedAt: null });
    await t.svc.publish(author, 'a1');
    expect(t.sent.inApp).toBeGreaterThan(0);
    expect(t.sent.line).toBeGreaterThan(0);
  });

  it('reads, acknowledgements, likes, comments and downloads are not touched', async () => {
    const t = make();
    await t.svc.update(author, 'a1', { title: 'New', summary: 'x', requireAck: false, attachments: [] });
    expect(t.forbiddenCalls).toEqual([]);
  });

  it('status, author and publish time cannot be changed through an edit', async () => {
    const t = make();
    await t.svc.update(author, 'a1', { title: 'New', status: 'draft', authorId: 'someone', publishedAt: null } as never);
    expect(Object.keys(t.updates[0]).sort()).toEqual(['editedAt', 'editedById', 'title']);
  });

  it('a save that changes nothing writes nothing — no "Edited" mark, no audit row', async () => {
    const t = make();
    await t.svc.update(author, 'a1', {
      title: 'Old title', summary: 'Old summary', content: '<p>Body</p>', coverImage: '', linkUrl: '',
      attachments: [{ url: 'https://files/f1.pdf', name: 'f1.pdf' }], priority: 'normal', requireAck: true, isPinned: false,
      audienceType: 'all', audienceRoles: [],
    });
    expect(t.updates).toHaveLength(0);
    expect(t.audits).toHaveLength(0);
  });
});

describe('the audit row', () => {
  it('names the changed fields with before and after, and who edited', async () => {
    const t = make();
    await t.svc.update(author, 'a1', { title: 'New title', summary: 'Old summary', content: '<p>Longer body</p>' });
    expect(t.audits).toHaveLength(1);
    const a = t.audits[0];
    expect(a).toMatchObject({ userId: 'author', action: 'update', entity: 'announcement', id: 'a1' });
    expect(a.meta.changes.sort()).toEqual(['content', 'title']); // summary was sent unchanged
    expect(a.meta.before.title).toBe('Old title');
    expect(a.meta.after.title).toBe('New title');
    expect(a.meta.after.content).toBe('18 characters'); // HTML body recorded by length
    expect(a.meta.editedBy).toBe('author');
    expect(a.meta.status).toBe('published');
  });
});

// ── web wiring ───────────────────────────────────────────────────────────────
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
// A block comment starts after whitespace or `{` — so `accept="image/*"` is not mistaken for one.
const strip = (t: string) => t.replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, '$1').replace(/(?<!:)\/\/.*$/gm, '');
const PAGE_RAW = readFileSync(repo('web', 'src', 'pages', 'NewsFeedPage.tsx'), 'utf8');
const PAGE = strip(PAGE_RAW);
const SCHEMA = readFileSync(repo('api', 'prisma', 'schema.prisma'), 'utf8');
const BOOT = readFileSync(repo('api', 'src', 'prisma', 'prisma.service.ts'), 'utf8');

describe('web — the Edit action', () => {
  it('CONTROL — the page source was read and comments stripped', () => {
    expect(PAGE).toContain('function CreateAnnouncementDialog(');
    expect(PAGE_RAW).toContain('The button is only a convenience');
    expect(PAGE).not.toContain('The button is only a convenience');
  });

  it('the page decides with the server’s rule: author, or the moderator roles', () => {
    const fn = PAGE.slice(PAGE.indexOf('function canEditAnnouncement('), PAGE.indexOf('function editedLabel('));
    expect(fn).toContain('a.authorId === user.id');
    expect(fn).toContain('can(user, ANN_MODERATOR_ROLES)');
    const web = /const ANN_MODERATOR_ROLES = \[([^\]]*)\]/.exec(PAGE)?.[1] ?? '';
    expect(web.split(',').map((s) => s.trim().replace(/'/g, '')).sort()).toEqual([...ANN_MODERATOR_ROLES].sort());
  });

  it('every way into the edit dialog is behind that rule — on the card and in the detail view', () => {
    const opens = [...PAGE.matchAll(/setEditing\((a|detail)\)/g)].map((m) => m[1]).sort();
    expect(opens).toEqual(['a', 'detail']);
    expect(PAGE).toMatch(/\{canEditAnnouncement\(user, a\) && \([\s\S]{0,250}setEditing\(a\)/);
    expect(PAGE).toMatch(/\{canEditAnnouncement\(user, detail\) && \([\s\S]{0,250}setEditing\(detail\)/);
    // NEGATIVE — the card button is not shown to every announcement author role
    expect(PAGE).not.toMatch(/\{canAuthor && [^}]*setEditing/);
  });

  it('saving an edit is a PATCH and never calls /publish', () => {
    const fn = PAGE.slice(PAGE.indexOf('const saveEdit = async'), PAGE.indexOf('const submit = async'));
    expect(fn).toContain('api.patch(`/announcements/${editing.id}`, body)');
    expect(fn).not.toContain('/publish');
    expect(fn).not.toContain('api.post');
  });

  it('the edit dialog is the create dialog, prefilled, with its files listed and removable', () => {
    expect(PAGE).toContain('<CreateAnnouncementDialog open={createOpen || !!editing} editing={editing}');
    expect(PAGE).toContain('setAttachments(v.attachments)');
    expect(PAGE).toContain('onDelete={() => setAttachments(attachments.filter((_, j) => j !== i))}');
  });

  it('new files are ADDED to the list, not swapped for it', () => {
    const fn = PAGE.slice(PAGE.indexOf('const onFiles = async'), PAGE.indexOf('const saveEdit = async'));
    expect(fn).toContain('setAttachments((p) => [...p, done])');
    expect(fn).not.toMatch(/setAttachments\(done\)/);
  });

  it('Attach and Take photo are both offered, through the announcement upload route', () => {
    expect(PAGE).toMatch(/accept="image\/\*" capture="environment" hidden onChange=\{onFiles\}/);
    expect(PAGE).toContain('>Take photo</Button>');
    expect(PAGE).toContain('>Attach</Button>');
    expect(PAGE).toContain("api.post<Attachment>('/announcements/upload', fd)");
  });

  it('"Edited" is dated from editedAt in Bangkok time — not updatedAt, which publishing also moves', () => {
    const fn = PAGE.slice(PAGE.indexOf('function editedLabel('), PAGE.indexOf('const AUDIENCE_ROLES'));
    expect(fn).toContain('a.editedAt');
    expect(fn).toContain('timeZone: BUSINESS_TIME_ZONE');
    expect(fn).not.toContain('updatedAt');
    expect(PAGE).toContain('{editedLabel(a) && ');
    expect(PAGE).toContain('{editedLabel(detail) && ');
  });

  it('the columns exist in the schema and in the boot migration', () => {
    const model = /model Announcement \{[\s\S]*?\n\}/.exec(SCHEMA)?.[0] ?? '';
    expect(model).toMatch(/editedAt\s+DateTime\?\s+@map\("edited_at"\)/);
    expect(model).toMatch(/editedById\s+String\?\s+@map\("edited_by_id"\)/);
    expect(BOOT).toContain('ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "edited_at" TIMESTAMP(3)');
    expect(BOOT).toContain('ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "edited_by_id" TEXT');
  });
});

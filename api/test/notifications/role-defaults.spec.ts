import { readFileSync } from 'fs';
import { join } from 'path';
import { UserRole } from '@prisma/client';

/**
 * Notification defaults by role (owner, 2026-10-30: "ทำ role-defaults เลย").
 *
 * The server has read these since the outbox was built: `smart-notification.service.ts` looks one
 * up for the recipient's role on every send and `resolveChannels` places it between the person's
 * own choice and the event's default. Two endpoints existed to read and write them, and **nothing
 * had ever called either one** — so the layer worked perfectly and could not be configured.
 *
 * What is pinned here is that the screen cannot lie about which of the three layers a row is on,
 * that a default can be taken back off, and that the list of roles cannot drift from the database.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const SERVICE = readFileSync(repo('api', 'src', 'notification-outbox', 'outbox.service.ts'), 'utf8');
const CONTROLLER = readFileSync(repo('api', 'src', 'notification-outbox', 'outbox.controller.ts'), 'utf8');
const PAGE = readFileSync(repo('web', 'src', 'pages', 'RoleNotificationDefaultsPage.tsx'), 'utf8');
const APP = readFileSync(repo('web', 'src', 'App.tsx'), 'utf8');
const LAYOUT = readFileSync(repo('web', 'src', 'components', 'Layout.tsx'), 'utf8');

describe('the endpoints are reachable at last', () => {
  it('a screen exists and calls both of them', () => {
    expect(PAGE).toMatch(/api\.get<Payload>\('\/notification-outbox\/role-defaults'/);
    expect(PAGE).toMatch(/api\.post\(`\/notification-outbox\/role-defaults\/\$\{data\.role\}\/\$\{row\.key\}`/);
  });

  it('with a route and a way to reach it that is not typing the URL', () => {
    expect(APP).toMatch(/path="\/notification-role-defaults"/);
    expect(LAYOUT).toMatch(/to: '\/notification-role-defaults'.*adminOnly: true/s);
  });
});

describe('the role list cannot drift from the database', () => {
  it('comes from Prisma, not from a list typed into the service', () => {
    expect(SERVICE).toMatch(/import \{ UserRole \} from '@prisma\/client'/);
    expect(SERVICE).toMatch(/roles: Object\.values\(UserRole\)/);
  });

  it('and the page renders whatever the server sends rather than its own copy', () => {
    expect(PAGE).toMatch(/data\.roles\.map/);
    // no role names spelled out on the page: that list has exactly one home
    expect(PAGE).not.toMatch(/'closer'|'agency_user'|'read_only'/);
  });

  it('every role in the database is offerable — the enum has the ten we expect', () => {
    const roles = Object.values(UserRole) as string[];
    expect(roles).toEqual(expect.arrayContaining(['manager', 'super_admin', 'admin', 'closer', 'sales', 'agency_user']));
    expect(roles.length).toBeGreaterThanOrEqual(10);
  });
});

describe('a default can be taken back off', () => {
  it('the service removes the override instead of only ever upserting one', () => {
    // (2026-12-01: an optional acting user follows, for the History line)
    expect(SERVICE).toMatch(/async clearRoleDefault\(role: string, eventKey: string[,)]/);
    expect(SERVICE).toMatch(/notificationRoleDefault\.deleteMany\(\{ where: \{ role, eventKey \} \}\)/);
  });

  it('it refuses an event key it does not know, the same as setting one does', () => {
    const clear = SERVICE.slice(SERVICE.indexOf('async clearRoleDefault'));
    expect(clear.slice(0, 400)).toMatch(/if \(!EVENT_KEYS\.has\(eventKey\)\) return \{ ok: false \}/);
  });

  it('the route is guarded exactly like the one that sets it', () => {
    const del = CONTROLLER.slice(CONTROLLER.indexOf("@Delete('role-defaults"));
    const set = CONTROLLER.slice(CONTROLLER.indexOf("@Post('role-defaults"));
    for (const block of [del.slice(0, 500), set.slice(0, 500)]) {
      expect(block).toMatch(/canManageNotifications\(user\.role\)/);
    }
    // manager named since RolesGuard stopped letting manager through every @Roles (2026-11-30)
    expect(CONTROLLER).toMatch(/@Roles\('admin', 'manager', 'super_admin'\)\s*\n\s*@Delete\('role-defaults/);
  });

  it('and the page offers it only where there is something to undo', () => {
    expect(PAGE).toMatch(/row\.set && canEdit &&/);
    expect(PAGE).toMatch(/api\.delete\(`\/notification-outbox\/role-defaults/);
  });
});

describe('the screen cannot lie about which layer a row is on', () => {
  it('the server says whether a stored default exists, and what the event ships with', () => {
    const method = SERVICE.slice(SERVICE.indexOf('async roleDefaults'), SERVICE.indexOf('async clearRoleDefault'));
    expect(method).toMatch(/set: !!d/);
    expect(method).toMatch(/eventDefault: \{ system: e\.defaultSystem/);
  });

  it('the row shows which, because both look like ticks', () => {
    expect(PAGE).toMatch(/label=\{row\.set \? 'Set for this role' : 'Event default'\}/);
  });

  it('resetting falls back to the event default the server sent, not to a guess', () => {
    expect(PAGE).toMatch(/channels: row\.eventDefault, set: false/);
  });

  it('the page states that this beats nobody who chose for themselves', () => {
    expect(PAGE).toMatch(/keeps their own choice/);
    expect(PAGE).toMatch(/everyone holding the role/);
  });
});

describe('a failed save does not leave a tick that was never stored', () => {
  it('both writes put the row back on error', () => {
    const toggle = PAGE.slice(PAGE.indexOf('const toggle ='), PAGE.indexOf('const reset ='));
    const reset = PAGE.slice(PAGE.indexOf('const reset ='), PAGE.indexOf('if (loading && !data)'));
    for (const fn of [toggle, reset]) {
      expect(fn).toMatch(/const before = row;/);
      expect(fn).toMatch(/apply\(row\.key, before\)/);
    }
  });
});

describe('the defaults are actually consulted when something is sent', () => {
  // the reason this screen is worth having at all — if this ever stops being true, the page
  // becomes a form that changes nothing, which is what it was built to fix
  const SMART = readFileSync(repo('api', 'src', 'notification', 'smart-notification.service.ts'), 'utf8');

  it('the sender looks up a role default and passes it to resolveChannels', () => {
    expect(SMART).toMatch(/roleDefault/);
    expect(SMART).toMatch(/resolveChannels\(/);
  });

  it('and the outbox does the same on its own path', () => {
    expect(SERVICE).toMatch(/notificationRoleDefault\.findUnique\(\{ where: \{ role_eventKey:/);
    expect(SERVICE).toMatch(/roleDefault: roleDefault \?/);
  });
});

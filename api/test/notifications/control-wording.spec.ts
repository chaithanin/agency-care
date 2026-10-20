/**
 * What the screen says about who may change a notification switch must be what the server does.
 *
 * On 14 October managers were given the switches (`NOTIFICATION_ADMIN_ROLES`), but the banner on the
 * Notification Center kept saying "Only administrators and super admins can change them". A manager
 * then read a sentence that was contradicted by the switch moving under their own hand, which
 * teaches people to distrust the screen's words - the expensive kind of wrong, because nothing
 * breaks and nobody reports it.
 *
 * So the wording is pinned here. These assertions fail if the role list changes and a sentence does
 * not, in either direction: the next person to widen or narrow the rule is told which words to fix.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { NOTIFICATION_ADMIN_ROLES, canManageNotifications } from '../../src/notification-outbox/channels';

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const CENTER = WEB('pages', 'NotificationCenterPage.tsx');
const SETTINGS = WEB('pages', 'NotificationSettingsPage.tsx');
const CONTROLLER = readFileSync(join(__dirname, '..', '..', 'src', 'notification', 'notification.controller.ts'), 'utf8');

/** Comments are prose; earlier specs in this project failed by matching their own commentary. */
const stripCommentLines = (src: string) => src
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  })
  .join('\n');

describe('the rule itself', () => {
  it('is the three roles the owner asked for', () => {
    expect(NOTIFICATION_ADMIN_ROLES).toEqual(['admin', 'super_admin', 'manager']);
    for (const r of NOTIFICATION_ADMIN_ROLES) expect(canManageNotifications(r)).toBe(true);
    for (const r of ['sales', 'closer', 'staff', 'read_only', 'agency_user']) {
      expect(canManageNotifications(r)).toBe(false);
    }
  });
});

describe('the page offers the switches to exactly those roles', () => {
  const body = stripCommentLines(CENTER);

  it('and decides from the permanent role, never the role switcher', () => {
    expect(body).toContain("canControl = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '')");
    const i = body.indexOf('canControl =');
    expect(body.slice(i, i + 120)).not.toContain('activeRole');
  });

  it('listing the same roles as the server, in the same order', () => {
    const listed = body.match(/canControl = \[([^\]]+)\]/)?.[1] ?? '';
    const roles = listed.split(',').map((s) => s.trim().replace(/'/g, ''));
    expect(roles).toEqual(NOTIFICATION_ADMIN_ROLES);
  });
});

describe('the sentences name the same roles as the rule', () => {
  // Both branches of the banner: the one a manager reads, and the one a seller reads.
  const sentences = [
    ...(CENTER.match(/'These switches turn[^']+'/g) ?? []),
    ...(SETTINGS.match(/ask an administrator[^<\n]*/g) ?? []),
  ];

  it('there are three of them - two banner branches and the read-only notice', () => {
    expect(sentences).toHaveLength(3);
  });

  it('every one names a manager, now that a manager may change them', () => {
    for (const s of sentences) expect(s.toLowerCase()).toContain('manager');
  });

  it('and none of them still says only an administrator or super admin', () => {
    for (const s of sentences) {
      expect(s).not.toMatch(/[Oo]nly administrators and super admins/);
      expect(s).not.toMatch(/[Oo]nly an administrator or super admin/);
    }
  });

  it('the banner says the switches apply to everyone in the company, in both branches', () => {
    const banners = CENTER.match(/'These switches turn[^']+'/g) ?? [];
    expect(banners).toHaveLength(2);
    for (const b of banners) expect(b).toContain('everyone in the company');
  });
});

describe('the server’s refusal says the same thing', () => {
  it('names all three roles, so the refused message and the banner agree', () => {
    const msg = CONTROLLER.match(/ForbiddenException\('([^']*switch notifications[^']*)'\)/)?.[1] ?? '';
    expect(msg).toBeTruthy();
    for (const word of ['administrator', 'super admin', 'manager']) {
      expect(msg.toLowerCase()).toContain(word);
    }
  });
});

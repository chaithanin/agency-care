import * as fs from 'fs';
import * as path from 'path';
import { NOTIFICATIONS } from './registry';
import { NotificationService } from '../notification/notification.service';
import { MessagingService } from '../notification/messaging.service';
import { LineService } from '../notification/line.service';
import { HelpRequestService } from '../help-request/help-request.service';

// PR 3: every notification the system sends answers to a switch on the Notification Center page.
// This test keeps it that way: a new sender that calls the raw send methods fails here until it either
// uses a keyed method (createInAppFor / sendEmailFor / notifyEmployeeFor / notifyEmployeeCardFor /
// pushTextFor) or is added below with the switch it checks.

const SRC = path.join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [p] : [];
  });
}
const files = sourceFiles(SRC).map((p) => ({ rel: path.relative(SRC, p).split(path.sep).join('/'), text: fs.readFileSync(p, 'utf8') }));

// A raw send: goes out without asking any notification's switch.
const RAW_SEND = /\.(createInApp|pushSmart|pushText|pushTextWithToken|pushFlex|pushMessage|sendEmail|notifyEmployee|notifyEmployeeCard|sendToUser)\(|inAppNotification\.create(Many)?\(/;

// Files allowed to use the raw methods, and the switch(es) each must check. An empty list means the
// file sends nothing on its own schedule — it is the delivery layer, or a send a person asked for
// (those follow the channel masters, which are enforced inside the delivery layer).
const ALLOWED: Record<string, { why: string; mustCheck: string[] }> = {
  // the delivery layer: channel masters live here, and the keyed methods are defined here
  'notification/notification.service.ts': { why: 'delivery layer', mustCheck: ['createInAppFor', 'sendEmailFor', "channelOn('email')", "channelOn('in_app')"] },
  'notification/line.service.ts': { why: 'delivery layer', mustCheck: ['pushTextFor', "channelOn('line')"] },
  'notification/messaging.service.ts': { why: 'delivery layer', mustCheck: ['notifyEmployeeFor', 'notifyEmployeeCardFor'] },
  'notifications/reminder.service.ts': { why: 'scheduled, gated at the start of each job', mustCheck: ['contract_expiry', 'daily_reminders', 'pr_morning', 'confirm_appointment', "channelOn('in_app')"] },
  'notification-outbox/outbox.service.ts': { why: 'every outbox event asks its own switch', mustCheck: ['gate.isOn(input.eventKey)'] },
  'notification/smart-notification.service.ts': { why: 'scheduled, gated per job', mustCheck: ['notifEnabled', "channelOn('in_app')"] },
  // scheduled jobs, gated at the start of the job
  'automation/automation.scheduler.ts': { why: 'scheduled', mustCheck: ['followup_reminders', 'followup_escalation'] },
  'daily-compliance/daily-compliance.service.ts': { why: 'scheduled', mustCheck: ['dpc_l1', 'dpc_l2', 'dpc_l3'] },
  'deals/deals.scheduler.ts': { why: 'scheduled', mustCheck: ['deal_digest'] },
  'deposits/deposits.service.ts': { why: 'scheduled + the manual follow-up button', mustCheck: ['deposit_followup'] },
  'payments/payments.scheduler.ts': { why: 'scheduled', mustCheck: ['payment_reminder'] },
  'notification/plan-escalation.service.ts': { why: 'scheduled', mustCheck: ['plan_reminder', 'plan_escalation'] },
  'seller-follow-up/seller-follow-up.service.ts': { why: 'scheduled, gated at the start; a repeated ring goes to the phone without a second bell entry', mustCheck: ["isOn('follow_up_ring')", "createInAppFor('follow_up_ring'", "channelOn('in_app')"] },
  'visit/compliance-reminder.service.ts': { why: 'scheduled', mustCheck: ['visit_no_plan', 'visit_escalate', 'visit_sla'] },
  'visit/visit-workflow.service.ts': { why: 'scheduled', mustCheck: ['visit_overdue_nudge'] },
  'promotion/promotion.service.ts': { why: 'publish = a person; countdown reminders = scheduled', mustCheck: ['promotion_reminders'] },
  'regulation/regulation.service.ts': { why: 'publish = a person; acknowledgement reminder = scheduled', mustCheck: ['regulation_ack_reminder'] },
  // one helper sends every help-request message and asks the switch it is given
  'help-request/help-request.service.ts': { why: 'notifyUsers(key, …) asks the switch first', mustCheck: ["'help_request_updates'", "'help_request_sla'", 'gate.isOn(key)'] },
  'workflow/workflow.service.ts': { why: 'workflow-step task = Task Assigned to Me; tagged at start = Tagged on a Workflow', mustCheck: ["isOn('task_assigned')", "isOn('workflow_tagged')", "isOn('workflow_agency_tagged')"] },
  // Events module: guests' registration / QR / reminder / welcome messages, delivered from its own queue
  'events/sender.service.ts': { why: 'Events guest messages: queued, then delivered only while the Events switch is on', mustCheck: ["isOn('events_line')", 'EVENTS_LINE_DAILY_BUDGET'] },
  // sent because a person pressed a button — channel masters only
  'announcement/announcement.service.ts': { why: 'a person publishes an announcement', mustCheck: [] },
  'promotion-message/message.service.ts': { why: 'a person sends a promotion message', mustCheck: [] },
  'inbox/inbox.service.ts': { why: 'a person answers a LINE chat in the Unified Inbox', mustCheck: [] },
  'line-account/line-account.service.ts': { why: 'a person answers a chat of another LINE account in the Unified Inbox (2026-12-10)', mustCheck: [] },
  'push/push.controller.ts': { why: "a person's own test push", mustCheck: [] },
  // `notification/notification.controller.ts` was here for the bell entry that `bind-line` wrote
  // ("confirmation of the person's own LINE link"). That route is gone — linking is
  // `POST /auth/link-line` — so the controller sends nothing now and the stale-entry guard below
  // is what noticed. Removed 2026-11-03.
};

describe('every sender answers to a switch', () => {
  it('no file outside the list sends with the raw methods', () => {
    const offenders = files.filter((f) => !ALLOWED[f.rel] && RAW_SEND.test(f.text)).map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it.each(Object.entries(ALLOWED))('%s still checks its switches', (rel, { mustCheck }) => {
    const f = files.find((x) => x.rel === rel);
    expect(f).toBeDefined();
    for (const s of mustCheck) expect(f!.text).toContain(s);
  });

  it('the list has no stale entries (each file still sends)', () => {
    const stale = Object.keys(ALLOWED).filter((rel) => !RAW_SEND.test(files.find((f) => f.rel === rel)?.text ?? ''));
    expect(stale).toEqual([]);
  });

  it('every automatic notification on the page is actually used by some code', () => {
    const code = files.filter((f) => f.rel !== 'notification-gate/registry.ts').map((f) => f.text).join('\n');
    const unused = NOTIFICATIONS.filter((n) => n.kind === 'auto' && !code.includes(`'${n.key}'`)).map((n) => n.key);
    expect(unused).toEqual([]);
  });

  it('LINE messages leave only from the three places that check the LINE master', () => {
    const direct = files.filter((f) => /v2\/bot\/message(\/(push|multicast|broadcast)|')/.test(f.text)).map((f) => f.rel).sort();
    expect(direct).toEqual(['broadcast/broadcast.service.ts', 'notification/line.service.ts', 'notification/notification.service.ts']);
    expect(files.find((f) => f.rel === 'broadcast/broadcast.service.ts')!.text).toContain('lineOn()');
    for (const rel of ['notification/line.service.ts', 'notification/notification.service.ts']) {
      expect(files.find((f) => f.rel === rel)!.text).toContain("channelOn('line')");
    }
  });

  it('a key used by a keyed call is a real notification on the page', () => {
    const keys = new Set(NOTIFICATIONS.map((n) => n.key));
    const used = files.flatMap((f) => [...f.text.matchAll(/\.(?:createInAppFor|sendEmailFor|notifyEmployeeFor|notifyEmployeeCardFor|pushTextFor)\('([a-z0-9_]+)'/g)].map((m) => m[1]));
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter((k) => !keys.has(k))).toEqual([]);
  });
});

// ── the keyed methods themselves ─────────────────────────────────────────────────────

const gate = (off: string[] = []) => ({
  isOn: jest.fn().mockImplementation(async (k: string) => !off.includes(k)),
  channelOn: jest.fn().mockResolvedValue(true),
  invalidate: jest.fn(),
});
const cfg = (vals: Record<string, string> = {}) => ({ get: (k: string, d?: unknown) => vals[k] ?? d }) as never;

describe('keyed sends follow their notification switch', () => {
  it('createInAppFor: off → no bell entry; on → as before', async () => {
    const prisma = { inAppNotification: { create: jest.fn().mockResolvedValue({ id: 'n1' }) } };
    const realtime = { emitToUser: jest.fn() };
    const push = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    const off = new NotificationService(prisma as never, cfg(), push as never, realtime as never, gate(['lead_created']) as never);
    expect(await off.createInAppFor('lead_created', 'u1', 't', 'b', 'lead_created')).toBeNull();
    expect(prisma.inAppNotification.create).not.toHaveBeenCalled();
    const on = new NotificationService(prisma as never, cfg(), push as never, realtime as never, gate() as never);
    await on.createInAppFor('lead_created', 'u1', 't', 'b', 'lead_created');
    expect(prisma.inAppNotification.create).toHaveBeenCalledTimes(1);
  });

  it('sendEmailFor: off → no email', async () => {
    const svc = new NotificationService({} as never, cfg({ SMTP_HOST: 'smtp.example' }), {} as never, {} as never, gate(['agency_welcome_email']) as never);
    const raw = jest.spyOn(svc, 'sendEmail');
    expect(await svc.sendEmailFor('agency_welcome_email', 'a@b', 's', 'h')).toBe(false);
    expect(raw).not.toHaveBeenCalled();
  });

  it('notifyEmployeeFor / notifyEmployeeCardFor: off → no LINE, Telegram, WhatsApp or WeCom', async () => {
    const svc = new MessagingService({} as never, {} as never, {} as never, {} as never, {} as never, gate(['unit_request']) as never);
    const text = jest.spyOn(svc, 'notifyEmployee').mockResolvedValue({} as never);
    const card = jest.spyOn(svc, 'notifyEmployeeCard').mockResolvedValue({} as never);
    await svc.notifyEmployeeFor('unit_request', 'e1', 'hi');
    await svc.notifyEmployeeCardFor('unit_request', 'e1', 'alt', {}, 'hi');
    expect(text).not.toHaveBeenCalled();
    expect(card).not.toHaveBeenCalled();
    await svc.notifyEmployeeFor('approval_requested', 'e1', 'hi');
    expect(text).toHaveBeenCalledTimes(1);
  });

  it('pushTextFor: off → no LINE message', async () => {
    const realFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}), text: async () => '' });
    global.fetch = fetchMock as never;
    try {
      const line = new LineService(cfg({ LINE_CHANNEL_ACCESS_TOKEN: 't' }), gate(['visit_checkout_thanks']) as never);
      expect(await line.pushTextFor('visit_checkout_thanks', 'U1', 'thanks')).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await line.pushTextFor('agency_contact_sales', 'U1', 'hi')).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      global.fetch = realFetch;
    }
  });

  it('help requests: updates off → nobody is told; SLA follows its own switch', async () => {
    const notif = { createInApp: jest.fn().mockResolvedValue(null) };
    const svc = new HelpRequestService({} as never, {} as never, {} as never, notif as never, {} as never, {} as never, gate(['help_request_updates']) as never);
    const send = (key: string) => (svc as any).notifyUsers(key, ['u1'], 't', 'b', '/help');
    await send('help_request_updates');
    expect(notif.createInApp).not.toHaveBeenCalled();
    await send('help_request_sla').catch(() => {}); // on: reaches delivery (later steps may need more mocks)
    expect(notif.createInApp).toHaveBeenCalledTimes(1);
  });
});

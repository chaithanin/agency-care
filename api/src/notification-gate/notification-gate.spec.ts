import { NotificationGate } from './notification-gate.service';
import { CHANNELS, CHANNEL_SWITCH_KEY, NOTIFICATIONS, OFF_AT_DEPLOY_2026_09, SECTIONS, seedRows } from './registry';
import { LineService } from '../notification/line.service';
import { NotificationService } from '../notification/notification.service';
import { TelegramService } from '../notification/telegram.service';
import { WhatsAppService } from '../notification/whatsapp.service';
import { OutboxService } from '../notification-outbox/outbox.service';

const prismaWith = (rows: Record<string, boolean>) => ({
  notificationSetting: { findMany: jest.fn().mockResolvedValue(Object.entries(rows).map(([notifType, isEnabled]) => ({ notifType, isEnabled }))) },
});

describe('the gate', () => {
  it('reads each switch; a key it does not know is ON (a missing row never stops a message)', async () => {
    const gate = new NotificationGate(prismaWith({ five_day_alert: false, channel_email: false }) as never);
    expect(await gate.isOn('five_day_alert')).toBe(false);
    expect(await gate.isOn('something_new')).toBe(true);
    expect(await gate.channelOn('email')).toBe(false);
    expect(await gate.channelOn('line')).toBe(true);
    expect(await gate.allowed('five_day_alert', 'line')).toBe(false);
  });

  it('reads the table once per 30 seconds, and again right after a change', async () => {
    const prisma = prismaWith({ midday: true });
    const gate = new NotificationGate(prisma as never);
    await gate.isOn('midday'); await gate.isOn('midday'); await gate.channelOn('line');
    expect(prisma.notificationSetting.findMany).toHaveBeenCalledTimes(1);
    gate.invalidate();
    await gate.isOn('midday');
    expect(prisma.notificationSetting.findMany).toHaveBeenCalledTimes(2);
  });

  it('if the table cannot be read, everything stays on (as before the gate)', async () => {
    const gate = new NotificationGate({ notificationSetting: { findMany: jest.fn().mockRejectedValue(new Error('db')) } } as never);
    expect(await gate.channelOn('line')).toBe(true);
  });
});

describe('the list of every notification', () => {
  it('has unique keys, known sections, and at least one channel each', () => {
    expect(new Set(NOTIFICATIONS.map((n) => n.key)).size).toBe(NOTIFICATIONS.length);
    for (const n of NOTIFICATIONS) {
      expect(SECTIONS).toContain(n.section);
      expect(n.channels.length).toBeGreaterThan(0);
    }
  });

  it('keeps every switch that existed before, so no existing setting is lost', () => {
    const keys = new Set(NOTIFICATIONS.map((n) => n.key));
    for (const k of ['daily_brief', 'midday', 'afternoon', 'evening', 'dpc_l1', 'dpc_l2', 'dpc_l3', 'visit_no_plan', 'visit_escalate', 'visit_sla', 'deal_digest',
      'plan_reminder', 'plan_escalation', 'contract_expiry', 'daily_reminders', 'pr_morning', 'confirm_appointment', 'notif_daily', 'notif_summary',
      'notif_tomorrow', 'notif_underplanned', 'payment_reminder', 'pr_due_soon', 'pr_escalation', 'five_day_alert', 'monthly_line_reminder',
      'weekly_price_list', 'weekly_email_alert']) {
      expect(keys.has(k)).toBe(true);
    }
  });

  it('seeds the four channel masters — Email off, the rest on', () => {
    const seeded = new Map(seedRows().map(([k, , on]) => [k, on]));
    expect(seeded.get(CHANNEL_SWITCH_KEY.email)).toBe(false);
    expect(seeded.get(CHANNEL_SWITCH_KEY.line)).toBe(true);
    expect(seeded.get(CHANNEL_SWITCH_KEY.in_app)).toBe(true);
    expect(seeded.get(CHANNEL_SWITCH_KEY.messaging)).toBe(true);
    expect(CHANNELS).toHaveLength(4);
  });

  it('the jobs that never ran start OFF — and are switched off once at deploy', () => {
    const seeded = new Map(seedRows().map(([k, , on]) => [k, on]));
    for (const k of ['notif_daily', 'notif_summary', 'notif_tomorrow', 'notif_underplanned', 'team_no_checkin', 'focus_agencies', 'monthly_low_plan', 'task_overdue_daily']) {
      expect(seeded.get(k)).toBe(false);
    }
    expect(OFF_AT_DEPLOY_2026_09.sort()).toEqual(['notif_daily', 'notif_summary', 'notif_tomorrow', 'notif_underplanned']);
  });

  it('a notification sent by a person has no switch of its own — it follows the channels', () => {
    const seededKeys = new Set(seedRows().map(([k]) => k));
    for (const n of NOTIFICATIONS.filter((x) => x.kind === 'manual')) expect(seededKeys.has(n.key)).toBe(false);
  });
});

// ── the channel masters, enforced where messages leave ─────────────────────────────

const gate = (off: string[]) => ({
  channelOn: jest.fn().mockImplementation(async (c: string) => !off.includes(c)),
  isOn: jest.fn().mockImplementation(async (k: string) => !off.includes(k)),
  invalidate: jest.fn(),
});
const config = (vals: Record<string, string>) => ({ get: (k: string, d?: unknown) => vals[k] ?? d }) as never;

describe('channel masters stop messages at the source', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;
  beforeEach(() => { fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}), text: async () => '' }); global.fetch = fetchMock as never; });
  afterAll(() => { global.fetch = realFetch; });

  it('LINE off: pushText / pushFlex / pushSmart send nothing — the test button still works', async () => {
    const line = new LineService(config({ LINE_CHANNEL_ACCESS_TOKEN: 't' }), gate(['line']) as never);
    expect(await line.pushText('U1', 'hi')).toBe(false);
    expect(await line.pushFlex('U1', 'alt', {})).toBe(false);
    await line.pushSmart('U1', 'Title\nbody');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await line.pushTestText('U1', '✅ LINE test')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('LINE on: messages go out as before', async () => {
    const line = new LineService(config({ LINE_CHANNEL_ACCESS_TOKEN: 't' }), gate([]) as never);
    expect(await line.pushText('U1', 'hi')).toBe(true);
  });

  it('Email off: no email is sent — whoever asks', async () => {
    const svc = new NotificationService({} as never, config({ SMTP_HOST: 'smtp.example' }), {} as never, {} as never, gate(['email']) as never);
    expect(await svc.sendEmail('a@b', 's', 'h')).toBe(false);
  });

  it('In-app off: no bell entry, no toast, no phone push', async () => {
    const prisma = { inAppNotification: { create: jest.fn() } };
    const push = { sendToUser: jest.fn() };
    const realtime = { emitToUser: jest.fn() };
    const svc = new NotificationService(prisma as never, config({}), push as never, realtime as never, gate(['in_app']) as never);
    expect(await svc.createInApp('u1', 't', 'b', 'x')).toBeNull();
    expect(prisma.inAppNotification.create).not.toHaveBeenCalled();
    expect(push.sendToUser).not.toHaveBeenCalled();
    expect(realtime.emitToUser).not.toHaveBeenCalled();
  });

  it('Telegram/WhatsApp/WeCom off: notifications stop, but the bots can still reply in a chat', async () => {
    const tg = new TelegramService(config({ TELEGRAM_BOT_TOKEN: 't' }), gate(['messaging']) as never);
    expect(await tg.sendText(1, 'hi')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    await tg.reply(1, 'answer');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const wa = new WhatsAppService(config({ WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: 'p' }), gate(['messaging']) as never);
    expect(await wa.sendText('66812345678', 'hi')).toBe(false);
    await wa.replyText('66812345678', 'answer');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('outbox notifications follow their switch', () => {
  it('switched off for everyone → nothing is claimed or sent', async () => {
    const prisma = { $executeRawUnsafe: jest.fn() };
    const svc = new OutboxService(prisma as never, {} as never, {} as never, gate(['stock_low']) as never);
    const r = await svc.notify({ eventKey: 'stock_low', targetUserId: 'u1', refId: 'r', title: 't', body: 'b' });
    expect(r).toEqual({ deduped: false, channels: [] });
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});

import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { TelegramService } from '../../src/notification/telegram.service';
import { WhatsAppService } from '../../src/notification/whatsapp.service';
import { WeComService } from '../../src/notification/wecom.service';

/**
 * A channel that cannot send says so at boot.
 *
 * The `channel_messaging` master switch is `defaultOn: true`, and the Notification Center describes
 * it to a manager as "Messages to staff who linked Telegram, WhatsApp or WeCom". None of the
 * credentials behind it exists:
 *
 *     TELEGRAM_BOT_TOKEN / _USERNAME / _WEBHOOK_SECRET      unset
 *     WHATSAPP_ACCESS_TOKEN / _PHONE_NUMBER_ID / ...        unset
 *     WECOM_CORP_ID / _CORP_SECRET / _AGENT_ID              unset
 *
 * — none of them is in `deploy.ps1`'s `$ENV_VARS`, which is the whole production environment
 * because `--set-env-vars` replaces the set.
 *
 * So the switch reads ON while `enabled` is false, and every send returns `false` without a word.
 * The only lines these three services have ever logged are failures of real API calls, which cannot
 * happen when there is no credential to call with. Thirty days of logs contain nothing from any of
 * them, and that silence was indistinguishable from "working, nothing to send".
 *
 * `PushService` already does the right thing — `Web Push disabled — VAPID keys not set` — and that
 * one line is the only reason the VAPID gap was findable at all. These three now match it.
 *
 * This is NOT a claim that messages are being lost. With no credentials nobody can link a chat in
 * the first place, so there is probably nothing to deliver. What was wrong is that the product
 * presented a live channel and the server never mentioned that it was inert.
 */

function spyLogs() {
  const warns: string[] = [];
  jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: unknown) => { warns.push(String(m)); });
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  return warns;
}

/** A ConfigService that knows nothing — production's actual state for these keys. */
const emptyConfig = { get: () => undefined } as never;
const configWith = (vals: Record<string, string>) =>
  ({ get: (k: string) => vals[k] }) as never;

afterEach(() => jest.restoreAllMocks());

describe('each channel reports its own absence', () => {
  it('Telegram', async () => {
    const warns = spyLogs();
    await new TelegramService(emptyConfig).onModuleInit();
    expect(warns.join('|')).toMatch(/Telegram disabled/);
    expect(warns.join('|')).toMatch(/TELEGRAM_BOT_TOKEN/);
  });

  it('WhatsApp', () => {
    const warns = spyLogs();
    new WhatsAppService(emptyConfig).onModuleInit();
    expect(warns.join('|')).toMatch(/WhatsApp disabled/);
    expect(warns.join('|')).toMatch(/WHATSAPP_ACCESS_TOKEN/);
  });

  it('WeCom', () => {
    const warns = spyLogs();
    new WeComService(emptyConfig).onModuleInit();
    expect(warns.join('|')).toMatch(/WeCom disabled/);
    expect(warns.join('|')).toMatch(/WECOM_CORP_ID/);
  });
});

describe('and stays quiet once it is configured', () => {
  it('WhatsApp with credentials says nothing at boot', () => {
    const warns = spyLogs();
    new WhatsAppService(configWith({
      WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '1',
    })).onModuleInit();
    expect(warns.filter((w) => /disabled/.test(w))).toEqual([]);
  });

  it('WeCom needs all three before it counts as configured', () => {
    const warns = spyLogs();
    // two of three is still not sendable, so it must still say so
    new WeComService(configWith({ WECOM_CORP_ID: 'a', WECOM_CORP_SECRET: 'b' })).onModuleInit();
    expect(warns.join('|')).toMatch(/WeCom disabled/);

    const ok = spyLogs();
    new WeComService(configWith({
      WECOM_CORP_ID: 'a', WECOM_CORP_SECRET: 'b', WECOM_AGENT_ID: 'c',
    })).onModuleInit();
    expect(ok.filter((w) => /disabled/.test(w))).toEqual([]);
  });
});

describe('the premise still holds', () => {
  const deploy = readFileSync(join(__dirname, '..', '..', '..', 'deploy.ps1'), 'utf8');

  it.each([
    ['TELEGRAM_BOT_TOKEN'],
    ['WHATSAPP_ACCESS_TOKEN'],
    ['WECOM_CORP_ID'],
  ])('%s is still absent from the deploy', (key) => {
    // When this fails, that channel has been configured — and then the right move is to delete
    // this expectation, not the boot log, which goes quiet by itself.
    expect(deploy).not.toContain(key);
  });

  it('while the messaging channel is still defaultOn', () => {
    const registry = readFileSync(
      join(__dirname, '..', '..', 'src', 'notification-gate', 'registry.ts'), 'utf8',
    );
    expect(registry).toMatch(/key: 'messaging'[\s\S]{0,200}?defaultOn: true/);
    // email is deliberately off, with a reason — so it is not part of this finding
    expect(registry).toMatch(/key: 'email'[\s\S]{0,200}?defaultOn: false/);
  });
});

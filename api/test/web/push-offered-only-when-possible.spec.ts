import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Do not offer to enable a push the server cannot send.
 *
 * Web push needs a VAPID key pair on the server. Until 2026-12-08 `deploy.ps1` had no place for one:
 * not in `$ENV_VARS` — which is the whole production environment, because `--set-env-vars` replaces
 * the set — and not among the secrets. Since then the pair is two OPTIONAL secrets, so a service may
 * still run without it, and says so at boot:
 *
 *     WARN [PushService] Web Push disabled — VAPID keys not set
 *
 * Both places that offer it gated on `pushSupported()`, which asks the BROWSER and nothing else. So
 * everyone saw "Enable Mobile Push" and a banner prompt, and whoever pressed it was told "The
 * server has not configured VAPID" — true, and meaningless to a salesperson.
 *
 * This one was not a silent failure, which is why it is a small fix rather than a large one:
 * `enablePush` did check, and both call sites did show the reason. What it was is a button that
 * could only ever fail, worded for a developer.
 *
 * The gate is on the server's answer, so the day the keys are set the button returns by itself —
 * no second switch to remember.
 */

const web = (...p: string[]) => join(__dirname, '..', '..', '..', 'web', 'src', ...p);
const read = (...p: string[]) => readFileSync(web(...p), 'utf8');
/** Comments stripped: push.ts explains this history at length and a guard must not match prose. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('the server is asked whether it can push at all', () => {
  const push = code(read('push.ts'));

  it('serverPushReady reads the key endpoint', () => {
    expect(push).toMatch(/export function serverPushReady\(\): Promise<boolean>/);
    expect(push).toContain("'/push/vapid-public-key'");
  });

  it('a failed probe counts as NOT ready — no key fetched means no subscription possible', () => {
    expect(push).toMatch(/\.catch\(\(\) => false\)/);
  });

  it('and it is asked once per page load, not per render', () => {
    expect(push).toMatch(/let serverReady: Promise<boolean> \| null = null/);
    expect(push).toMatch(/if \(!serverReady\)/);
  });
});

describe('neither entry point offers it without that', () => {
  it('the NotificationsPage button', () => {
    const page = code(read('pages', 'NotificationsPage.tsx'));
    expect(page).toMatch(/\{pushSupported\(\) && pushReady && \(/);
    expect(page).toMatch(/serverPushReady\(\)\.then\(setPushReady\)/);
  });

  it('and the PushBanner prompt', () => {
    const banner = code(read('components', 'PushBanner.tsx'));
    expect(banner).toMatch(/const showPrompt = pushSupported\(\) && pushReady &&/);
    expect(banner).toMatch(/serverPushReady\(\)\.then\(setPushReady\)/);
  });

  it('neither gates on pushSupported ALONE any more — that was the bug', () => {
    for (const f of [code(read('pages', 'NotificationsPage.tsx')), code(read('components', 'PushBanner.tsx'))]) {
      // every `pushSupported()` used as a render gate must be paired with pushReady
      const gates = f.match(/pushSupported\(\) &&[^\n]*/g) ?? [];
      expect(gates.length).toBeGreaterThan(0);
      for (const g of gates) expect(g).toContain('pushReady');
    }
  });
});

describe('what the person is told if they ever do reach it', () => {
  it('plain words, not VAPID', () => {
    const push = code(read('push.ts'));
    expect(push).toContain('Mobile notifications are not switched on for this workspace yet');
    expect(push).not.toContain('The server has not configured VAPID');
  });

  it('and the old wording would have been caught by that', () => {
    // A guard that matches nothing proves nothing.
    expect("return { ok: false, reason: 'The server has not configured VAPID' };")
      .toContain('The server has not configured VAPID');
  });
});

describe('the premise still holds', () => {
  it('the deploy attaches the pair only from optional secrets, so a service without it is still possible', () => {
    const deploy = readFileSync(join(__dirname, '..', '..', '..', 'deploy.ps1'), 'utf8');
    const service = readFileSync(join(__dirname, '..', '..', 'src', 'push', 'push.service.ts'), 'utf8');
    expect(service).toContain('VAPID_PUBLIC_KEY');
    const optional = deploy.slice(deploy.indexOf('$OPTIONAL_SECRETS ='), deploy.indexOf('function Test-SecretExists'));
    const named = (s: string) => s.match(/"VAPID_(PUBLIC|PRIVATE)_KEY"/g) ?? [];
    expect(named(optional)).toHaveLength(2);
    // nowhere else: not a required secret, and never a value written in the script
    expect(named(deploy)).toHaveLength(2);
    expect(deploy).not.toMatch(/VAPID_\w+=/);
  });
});

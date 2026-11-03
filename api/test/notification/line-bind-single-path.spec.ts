import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * One way to bind a LINE account to an employee, and it is the verified one.
 *
 * `POST /api/notifications/bind-line` and `PATCH /api/notifications/unbind-line` existed until
 * 2026-11-03 and wrote `Employee.lineUserId` straight from the request body. The route sweep found
 * them with no caller anywhere in web/, agency-mobile/ or booking/ — the app has always linked
 * through `POST /auth/link-line`, which:
 *
 *   1. requires the one-shot `purpose: 'line-link'` token that `GET /auth/line-link-token` issues
 *      to the signed-in user,
 *   2. verifies LINE's own signed id token and prefers LINE's claim over the page's, and
 *   3. clears that `lineUserId` off any other employee first, so one LINE account maps to one
 *      employee.
 *
 * The removed pair did none of the three. Two employees could hold the same id, each having the
 * staff rich menu pushed to that chat, and any signed-in employee could point their own alerts at
 * someone else's phone by typing the id. Nothing logged it, because nothing was wrong as far as
 * the code was concerned — the weaker of two rules simply answered first.
 *
 * What is worth testing is not that the write works (AuthService has its own tests) but that the
 * second door stays shut: a handler added later that takes a `lineUserId` from a body would be
 * invisible in review and would re-open it.
 *
 * Writing this test found a third door. `POST /line/webhook` reads the id out of the event, which
 * is correct — LINE signs the payload — but the check read `if (secret && signature)`, so it was
 * skipped entirely when either was missing, and `LINE_CHANNEL_SECRET` is an optional secret in
 * deploy.ps1. That is now a refusal; see the guard below.
 */

const SRC = join(__dirname, '..', '..', 'src');

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...tsFiles(p));
    else if (entry.endsWith('.ts')) out.push(p);
  }
  return out;
}

/** Comments stripped: the note that explains a rule must not be what satisfies it. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const rel = (f: string) => f.slice(SRC.length + 1).replace(/\\/g, '/');

describe('the LINE binding has one door', () => {
  const controllers = tsFiles(SRC).filter((f) => f.endsWith('.controller.ts'));

  it('finds the controllers at all', () => {
    // Without this the next test passes on an empty list, which is how a scan like this rots.
    expect(controllers.length).toBeGreaterThanOrEqual(90);
  });

  /**
   * Two controllers may touch a `lineUserId`, and each one has something that vouches for who the
   * id belongs to:
   *
   *   auth/auth.controller.ts          the link token plus LINE's signed id token
   *   notification/line-webhook        `X-Line-Signature`, so the id comes from LINE, not a caller
   *
   * A third entry is the mistake this file exists to stop: a handler that takes the id from a
   * caller and believes it. If one is added deliberately, say here what vouches for it.
   */
  const ALLOWED = ['auth/auth.controller.ts', 'notification/line-webhook.controller.ts'];

  it('only the two verified controllers touch a lineUserId', () => {
    const touching = controllers
      .map((f) => [rel(f), code(readFileSync(f, 'utf8'))] as const)
      .filter(([, src]) => /lineUserId/.test(src))
      .map(([name]) => name)
      .sort();
    expect(touching).toEqual([...ALLOWED].sort());
  });

  it('CONTROL — the scan can see a lineUserId in a controller', () => {
    // `toEqual` above would also pass on an empty list if the read or the regex broke.
    const auth = code(readFileSync(join(SRC, 'auth', 'auth.controller.ts'), 'utf8'));
    expect(auth).toMatch(/lineUserId/);
  });

  it('and the webhook refuses anything it cannot attribute to LINE', () => {
    // It was fail-open: `if (secret && signature)` skipped the check when either was missing, and
    // an unsigned POST could bind an agency or clear an employee's binding on `unfollow`.
    const hook = code(readFileSync(join(SRC, 'notification', 'line-webhook.controller.ts'), 'utf8'));
    expect(hook).toContain('if (!secret || !signature)');
    expect(hook).toContain('timingSafeEqual');
    expect(hook).not.toContain('if (secret && signature)');
  });

  it('the removed routes are gone', () => {
    const notif = readFileSync(join(SRC, 'notification', 'notification.controller.ts'), 'utf8');
    expect(code(notif)).not.toContain("'bind-line'");
    expect(code(notif)).not.toContain("'unbind-line'");
    // CONTROL for the two guards above: this is the shape they look for.
    expect("  @Post('bind-line')").toContain("'bind-line'");
  });

  it('and so are the service methods behind them', () => {
    const smart = code(readFileSync(join(SRC, 'notification', 'smart-notification.service.ts'), 'utf8'));
    expect(smart).not.toMatch(/\basync bindLine\b/);
    expect(smart).not.toMatch(/\basync unbindLine\b/);
  });
});

describe('what the surviving path checks', () => {
  const service = readFileSync(join(SRC, 'auth', 'auth.service.ts'), 'utf8');
  const linkLine = /async linkLine\([\s\S]*?\n  }/.exec(service)?.[0] ?? '';

  it('captured the right method', () => {
    expect(linkLine).toContain('employee.update');
    expect(linkLine).toContain('lineUserId');
  });

  it('1 — it will not act on a token issued for anything else', () => {
    expect(linkLine).toContain("payload.purpose !== 'line-link'");
  });

  it('2 — it asks LINE who this is instead of believing the page', () => {
    expect(linkLine).toContain('verifyLineIdToken');
    expect(linkLine).toContain('decideIdentity');
  });

  it('3 — it takes the id off whoever else holds it, so the mapping stays one to one', () => {
    // Without this a second employee binding the same id would leave both rows pointing at one
    // chat, and every notification for either of them would land in the same place.
    expect(linkLine).toMatch(/employee\.findFirst\(\{\s*where:\s*\{\s*lineUserId\s*\}/);
    expect(linkLine).toContain('lineUserId: null');
  });

  it('and it refreshes the rich menu itself — nothing else has to', () => {
    // This is why deleting SmartNotificationService.bindLine lost no behaviour.
    expect(linkLine).toContain('richMenu.refreshFor');
  });
});

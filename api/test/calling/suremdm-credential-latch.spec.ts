import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { SureMdmClient } from '../../src/calling/suremdm.client';

/**
 * An hourly job that could not possibly succeed, retried for five days (2026-10-08).
 *
 * Measured from production logs, not reported:
 *
 *     120 identical failures over 128 hours, every ~64 minutes since 2026-10-03
 *     HTTP 401 "PASSWORD_EXPIRED"
 *
 * Retrying was pointless for a reason specific to how this runs: **Cloud Run reads a secret only
 * when an instance starts.** Updating `agency-suremdm-password` changes nothing for a process
 * already running — this instance keeps the rejected password until a new revision is deployed. So
 * the latch is per-instance and needs no expiry: a deploy gives a fresh process, which tries again.
 *
 * What this does NOT do is hide the problem. The reason and the remedy are logged once at ERROR,
 * and `GET /calling/suremdm/status` reports the state, so "connected but not syncing" can be told
 * apart from "never configured". What it stops is 24 identical warnings a day burying every other
 * signal in the log — which is exactly what happened for five days.
 */

const ENV_KEYS = ['SUREMDM_BASE_URL', 'SUREMDM_API_KEY', 'SUREMDM_USERNAME', 'SUREMDM_PASSWORD'];

/** A connected client whose `fetch` is ours. */
function client(responses: { status: number; body?: string }[]) {
  const c = new SureMdmClient();
  (c as unknown as { logger: unknown }).logger = {
    log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
  };
  const calls: string[] = [];
  let i = 0;
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    calls.push(String(url));
    const r = responses[Math.min(i++, responses.length - 1)];
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => r.body ?? '',
      json: async () => ({ rows: [] }),
    };
  });
  return { c, calls, logger: (c as unknown as { logger: { error: jest.Mock; warn: jest.Mock } }).logger };
}

const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV_KEYS) { saved[k] = process.env[k]; process.env[k] = 'set'; }
});
afterEach(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

describe('credentials refused', () => {
  it('a 401 latches, and the SECOND call never reaches the network', async () => {
    // This is the whole point: 120 calls became 1.
    const { c, calls } = client([{ status: 401, body: 'PASSWORD_EXPIRED' }]);
    await expect(c.get('api/device')).rejects.toThrow(/rejected this instance/i);
    expect(calls).toHaveLength(1);
    await expect(c.get('api/device')).rejects.toThrow(/rejected this instance/i);
    expect(calls).toHaveLength(1); // still one
  });

  it('403 latches too — also a refusal, not a transient fault', async () => {
    const { c, calls } = client([{ status: 403, body: 'forbidden' }]);
    await expect(c.get('api/device')).rejects.toThrow();
    await expect(c.get('api/device')).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('logs the reason and the remedy ONCE, at error level', async () => {
    const { c, logger } = client([{ status: 401, body: 'PASSWORD_EXPIRED' }]);
    await expect(c.get('api/device')).rejects.toThrow();
    await expect(c.get('api/device')).rejects.toThrow();
    await expect(c.get('api/device')).rejects.toThrow();
    expect(logger.error).toHaveBeenCalledTimes(1);
    const said = String(logger.error.mock.calls[0][0]);
    expect(said).toContain('agency-suremdm-password');
    expect(said).toContain('deploy');
    expect(said).toContain('secrets only when an instance starts');
  });

  it('the message names what was refused, so the log is diagnosable', async () => {
    const { c } = client([{ status: 401, body: 'PASSWORD_EXPIRED' }]);
    await expect(c.get('api/device')).rejects.toThrow();
    expect(c.credentialsRejectedMessage).toContain('401');
    expect(c.credentialsRejectedMessage).toContain('PASSWORD_EXPIRED');
  });

  it('reports when it happened', async () => {
    const { c } = client([{ status: 401 }]);
    expect(c.credentialsRejected).toBe(false);
    expect(c.credentialsRejectedSince).toBeNull();
    await expect(c.get('api/device')).rejects.toThrow();
    expect(c.credentialsRejected).toBe(true);
    expect(c.credentialsRejectedSince).toBeInstanceOf(Date);
  });
});

describe('what must NOT latch', () => {
  it('a 500 keeps retrying — it is transient, and the next tick may work', async () => {
    const { c, calls } = client([{ status: 500, body: 'upstream boom' }]);
    await expect(c.get('api/device')).rejects.toThrow(/HTTP 500/);
    await expect(c.get('api/device')).rejects.toThrow(/HTTP 500/);
    expect(calls).toHaveLength(2); // both went out
    expect(c.credentialsRejected).toBe(false);
  });

  it('a 429 keeps retrying too', async () => {
    const { c, calls } = client([{ status: 429 }]);
    await expect(c.get('api/device')).rejects.toThrow();
    await expect(c.get('api/device')).rejects.toThrow();
    expect(calls).toHaveLength(2);
    expect(c.credentialsRejected).toBe(false);
  });

  it('a 500 then a success leaves nothing latched', async () => {
    const { c } = client([{ status: 500 }, { status: 200 }]);
    await expect(c.get('api/device')).rejects.toThrow();
    await expect(c.get('api/device')).resolves.toEqual({ rows: [] });
    expect(c.credentialsRejected).toBe(false);
  });

  it('an unconfigured client still says so, rather than claiming refusal', async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    const { c } = client([{ status: 200 }]);
    await expect(c.get('api/device')).rejects.toThrow(/not connected yet/);
    expect(c.credentialsRejected).toBe(false);
  });
});

describe('the rest of the system reacts to it', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('the hourly job skips instead of calling and warning again', () => {
    const src = SRC('calling', 'calling.scheduler.ts');
    expect(src).toContain('if (this.sure.credentialsRejected)');
    // the per-tick warning is what buried the log; it must not be reachable in this state
    const guard = src.indexOf('if (this.sure.credentialsRejected)');
    const warn = src.indexOf('SureMDM scheduled sync failed');
    expect(guard).toBeLessThan(warn);
  });

  it('the manual sync is blocked too — with the explanation, not a bare 401', () => {
    // Somebody who has just updated the secret and presses Sync would otherwise get the same 401
    // with no hint that a deploy is what applies it.
    const src = SRC('calling', 'suremdm.client.ts');
    const assert = /private assert\(\) \{[\s\S]*?\n  }/.exec(src)?.[0] ?? '';
    expect(assert).toContain('credentialsRejectedAt');
    expect(assert).toContain('credentialsRejectedMessage');
  });

  it('the status endpoint shows it, so "not syncing" is distinguishable from "not set up"', () => {
    const src = SRC('calling', 'calling.service.ts');
    const status = /sureStatus\(\) \{[\s\S]*?\n  }/.exec(src)?.[0] ?? '';
    expect(status).toContain('credentialsRejected');
    expect(status).toContain('credentialsRejectedSince');
    expect(status).toContain('credentialsRejectedMessage');
  });
});

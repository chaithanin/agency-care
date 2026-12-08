import { generateKeyPairSync } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PushService } from '../../src/push/push.service';

/**
 * The keys that let a closed phone ring (2026-12-08). They are optional, so nothing about them may keep
 * the service from starting: not their absence, and not a pair that was pasted wrongly.
 */
const pair = () => {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }) as { x: string; y: string; d: string };
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return { pub: point.toString('base64url'), priv: jwk.d };
};
const start = (env: Record<string, string | undefined>) => {
  const svc = new PushService({} as never, { get: (k: string) => env[k] } as never);
  const said: string[] = [];
  Object.assign(svc as unknown as { logger: object }, { logger: { log: (m: string) => said.push(m), warn: (m: string) => said.push(m), error: (m: string) => said.push(m) } });
  svc.onModuleInit();
  return { svc, said: said.join() };
};

describe('the Web Push keys', () => {
  it('are used, with the line break a console adds left out', () => {
    const { pub, priv } = pair();
    const { svc, said } = start({ VAPID_PUBLIC_KEY: `${pub}\r\n`, VAPID_PRIVATE_KEY: `${priv}\n` });
    expect(said).toContain('Web Push enabled');
    expect(svc.publicKey).toBe(pub);
  });
  it('missing, or only one of them: push is off and no device is asked to subscribe', () => {
    for (const env of [{}, { VAPID_PUBLIC_KEY: pair().pub }, { VAPID_PRIVATE_KEY: pair().priv }]) {
      const { svc, said } = start(env);
      expect(said).toContain('VAPID keys not set');
      expect(svc.publicKey).toBeNull();
    }
  });
  it('not valid: push is off, and the service still starts', () => {
    const { priv } = pair();
    const { svc, said } = start({ VAPID_PUBLIC_KEY: 'not-a-key', VAPID_PRIVATE_KEY: priv });
    expect(said).toContain('not valid');
    expect(said).not.toContain(priv);
    expect(svc.publicKey).toBeNull();
  });
  it('are attached by the deploy script when the secrets exist, and only then', () => {
    const deploy = readFileSync(join(__dirname, '..', '..', '..', 'deploy.ps1'), 'utf8');
    const optional = deploy.slice(deploy.indexOf('$OPTIONAL_SECRETS ='), deploy.indexOf('function Test-SecretExists'));
    for (const k of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'RESPONDIO_WEBHOOK_KEYS']) expect(optional).toContain(`"${k}"`);
  });
});

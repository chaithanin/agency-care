import { createSign, generateKeyPairSync, randomBytes } from 'crypto';
import {
  SSO_AUDIENCE, SSO_ISSUER, portalEnabled, sameAgencyCode, ssoVerifyConfig, syncEnabled, verifySsoTicket,
} from './booking-sso.rules';

const pair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { priv: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), pub: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
};
const A = pair();
const B = pair();
const NOW = Date.parse('2026-12-10T10:00:00Z');
const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');

/** Written the way Booking's signer writes it — the two must stay interchangeable. */
function ticket(over: Record<string, unknown> = {}, o: { priv?: string; header?: Record<string, unknown> } = {}) {
  const iat = Math.floor(NOW / 1000);
  const claims = { iss: SSO_ISSUER, aud: SSO_AUDIENCE, sub: 'agency_a', agc: 'AG-1', jti: randomBytes(16).toString('base64url'), iat, exp: iat + 60, ...over };
  const input = `${b64(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: 'booking-1', ...(o.header ?? {}) }))}.${b64(JSON.stringify(claims))}`;
  const sig = createSign('SHA256').update(input).sign({ key: o.priv ?? A.priv, dsaEncoding: 'ieee-p1363' });
  return { token: `${input}.${b64(sig)}`, claims };
}

describe('verifySsoTicket', () => {
  it('accepts a ticket signed by Booking and returns its claims', () => {
    const { token, claims } = ticket();
    expect(verifySsoTicket(token, A.pub, { now: NOW })).toEqual({ ok: true, claims });
  });

  it.each([
    ['another key', () => verifySsoTicket(ticket().token, B.pub, { now: NOW }), 'signature'],
    ['a tampered payload', () => { const [h, p, s] = ticket().token.split('.'); const f = b64(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), agc: 'AG-OTHER' })); return verifySsoTicket(`${h}.${f}.${s}`, A.pub, { now: NOW }); }, 'signature'],
    ['an expired ticket', () => verifySsoTicket(ticket().token, A.pub, { now: NOW + 66_000 }), 'expired'],
    ['a ticket from the future', () => verifySsoTicket(ticket().token, A.pub, { now: NOW - 60_000 }), 'not-yet-valid'],
    ['the wrong issuer', () => verifySsoTicket(ticket({ iss: 'evil.example' }).token, A.pub, { now: NOW }), 'issuer'],
    ['the wrong audience', () => verifySsoTicket(ticket({ aud: 'other' }).token, A.pub, { now: NOW }), 'audience'],
    ['a long-lived ticket', () => verifySsoTicket(ticket({ exp: Math.floor(NOW / 1000) + 3600 }).token, A.pub, { now: NOW }), 'lifetime'],
    ['a missing subject', () => verifySsoTicket(ticket({ sub: '' }).token, A.pub, { now: NOW }), 'claims'],
    ['a missing agency code', () => verifySsoTicket(ticket({ agc: undefined }).token, A.pub, { now: NOW }), 'claims'],
    ['a missing jti', () => verifySsoTicket(ticket({ jti: ' ' }).token, A.pub, { now: NOW }), 'claims'],
    ['a non-numeric expiry', () => verifySsoTicket(ticket({ exp: 'soon' }).token, A.pub, { now: NOW }), 'claims'],
    ['alg none', () => verifySsoTicket(ticket({}, { header: { alg: 'none' } }).token, A.pub, { now: NOW }), 'alg'],
    ['HS256', () => verifySsoTicket(ticket({}, { header: { alg: 'HS256' } }).token, A.pub, { now: NOW }), 'alg'],
  ])('refuses %s', (_name, run, reason) => {
    expect(run()).toEqual({ ok: false, reason });
  });

  it.each([undefined, null, 5, {}, '', 'a.b', 'a.b.c.d', '...', 'x.y.z'])('refuses garbage %p', (bad) => {
    expect(verifySsoTicket(bad, A.pub, { now: NOW }).ok).toBe(false);
  });

  it('a signature of the wrong length is refused before any key is touched', () => {
    const [h, p] = ticket().token.split('.');
    expect(verifySsoTicket(`${h}.${p}.${Buffer.alloc(70).toString('base64url')}`, A.pub, { now: NOW })).toEqual({ ok: false, reason: 'signature' });
  });

  it('checks the key id only when one is configured, and the header never picks the key', () => {
    const t = ticket().token;
    expect(verifySsoTicket(t, A.pub, { now: NOW, expectedKid: 'booking-1' }).ok).toBe(true);
    expect(verifySsoTicket(t, A.pub, { now: NOW, expectedKid: 'booking-2' })).toEqual({ ok: false, reason: 'kid' });
    expect(verifySsoTicket(t, A.pub, { now: NOW, expectedKid: null }).ok).toBe(true);
  });

  it('a ticket signed by the right key but with its own key id still passes only with the right key', () => {
    expect(verifySsoTicket(ticket({}, { priv: B.priv }).token, A.pub, { now: NOW })).toEqual({ ok: false, reason: 'signature' });
  });
});

describe('configuration', () => {
  it('the verifier is off without a usable public key, and reads a PEM written with \\n', () => {
    expect(ssoVerifyConfig({})).toBeNull();
    expect(ssoVerifyConfig({ BOOKING_SSO_PUBLIC_KEY: 'not a key' })).toBeNull();
    const c = ssoVerifyConfig({ BOOKING_SSO_PUBLIC_KEY: A.pub.replace(/\n/g, '\\n'), BOOKING_SSO_KEY_ID: ' booking-1 ' })!;
    expect(c.expectedKid).toBe('booking-1');
    expect(verifySsoTicket(ticket().token, c.publicKeyPem, { now: NOW }).ok).toBe(true);
  });
  it('the switches are off unless set to a yes-word', () => {
    expect(portalEnabled({})).toBe(false);
    expect(portalEnabled({ AGENCY_PORTAL_ENABLED: '0' })).toBe(false);
    expect(portalEnabled({ AGENCY_PORTAL_ENABLED: '1' })).toBe(true);
    expect(syncEnabled({})).toBe(false);
    expect(syncEnabled({ BOOKING_SYNC_ENABLED: 'true' })).toBe(true);
  });
  it('agency codes are compared ignoring case and spaces, and never when either is empty', () => {
    expect(sameAgencyCode(' AG-1', 'ag-1 ')).toBe(true);
    expect(sameAgencyCode('AG-1', 'AG-2')).toBe(false);
    expect(sameAgencyCode('', '')).toBe(false);
    expect(sameAgencyCode(null, 'AG-1')).toBe(false);
  });
});

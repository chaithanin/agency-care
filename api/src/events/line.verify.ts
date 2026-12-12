import { bad } from './events.util';

/**
 * Verifies a LIFF ID token with LINE's documented endpoint (POST https://api.line.me/oauth2/v2.1/verify).
 * Needs the LINE *Login* channel id the LIFF app belongs to (EVENTS_LIFF_CHANNEL_ID). Never trusts a client-supplied user id.
 */
export async function verifyLiffIdToken(idToken: string): Promise<{ userId: string; displayName?: string }> {
  const clientId = process.env.EVENTS_LIFF_CHANNEL_ID;
  if (!clientId) throw bad('LIFF_NOT_CONFIGURED', 'LIFF is not configured');
  const res = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: clientId }), signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res || !res.ok) throw bad('LIFF_TOKEN_INVALID', 'LINE sign-in could not be verified');
  const j = (await res.json()) as { sub?: string; name?: string };
  if (!j.sub) throw bad('LIFF_TOKEN_INVALID', 'LINE sign-in could not be verified');
  return { userId: j.sub, displayName: j.name };
}

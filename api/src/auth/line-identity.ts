/**
 * Proving a LINE account really belongs to the person linking it.
 *
 * The LIFF page used to post the LINE user id it read from the phone, and the server trusted it.
 * Anyone able to call the endpoint with a valid link token could therefore bind SOMEONE ELSE's
 * LINE id to their own staff record and receive that person's notifications.
 *
 * LINE signs an ID token for the logged-in user. Verifying it with LINE returns the user id
 * (`sub`) as LINE itself sees it, so the id can no longer be chosen by the caller.
 * Docs: POST https://api.line.me/oauth2/v2.1/verify  (id_token + client_id)
 */

export interface LineIdTokenClaims {
  sub: string;
  aud?: string;
  exp?: number;
  name?: string;
  picture?: string;
}

export interface VerifyResult {
  ok: boolean;
  lineUserId?: string;
  pictureUrl?: string;
  error?: string;
}

/** A real LINE user id: "U" + 32 hex characters. */
export function isLineUserId(id: unknown): id is string {
  return typeof id === 'string' && /^U[0-9a-f]{32}$/i.test(id.trim());
}

/**
 * Decide what to trust, given what the page sent and how the server is configured.
 * Pure so the rules are testable without calling LINE.
 *
 * - an ID token is always preferred, and its `sub` wins over anything the page claimed
 * - without an ID token: refused when strict mode is on, otherwise the old behaviour is kept
 *   (so existing links keep working until every phone has the new page)
 */
export function decideIdentity(input: {
  idTokenClaims?: LineIdTokenClaims | null;
  claimedLineUserId?: string | null;
  strict: boolean;
}): { lineUserId?: string; source: 'verified' | 'claimed'; error?: string } {
  const verified = input.idTokenClaims?.sub;
  if (verified) {
    if (!isLineUserId(verified)) return { source: 'verified', error: 'LINE returned an unexpected user id' };
    return { lineUserId: verified, source: 'verified' };
  }
  if (input.strict) {
    return { source: 'claimed', error: 'This version of the LINE page can no longer link an account. Please reopen it from Agency Care.' };
  }
  const claimed = (input.claimedLineUserId ?? '').trim();
  if (!isLineUserId(claimed)) return { source: 'claimed', error: 'No usable LINE account id was supplied' };
  return { lineUserId: claimed, source: 'claimed' };
}

/** Ask LINE to verify the ID token. Returns the claims, or an error message. */
export async function verifyLineIdToken(idToken: string, channelId: string): Promise<{ claims?: LineIdTokenClaims; error?: string }> {
  try {
    const res = await fetch('https://api.line.me/oauth2/v2.1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: idToken, client_id: channelId }).toString(),
    });
    const json = (await res.json().catch(() => ({}))) as LineIdTokenClaims & { error_description?: string; error?: string };
    if (!res.ok) return { error: json.error_description ?? json.error ?? `LINE refused the ID token (${res.status})` };
    if (json.aud && json.aud !== channelId) return { error: 'The ID token was issued for a different LINE channel' };
    return { claims: json };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

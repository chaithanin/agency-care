/**
 * What to say when Venio will not talk to us.
 *
 * Every Venio page answered "Internal server error" for months. The cause was never in our
 * code: the client id, the client secret and the subscription key were never set on the
 * server, so we asked Venio for a token with an empty client and Venio answered
 * `{"error":"invalid_client"}`. A plain `throw new Error()` in Nest becomes a 500 whose
 * message is replaced with "Internal server error", which told nobody anything.
 *
 * So the rules for the message live here, where a test can hold them down.
 */

/** The three values Venio needs. `VENIO_TOKEN_URL`/`VENIO_API_BASE` have working defaults. */
export const VENIO_ENV_KEYS = [
  'VENIO_CLIENT_ID',
  'VENIO_CLIENT_SECRET',
  'VENIO_SUBSCRIPTION_KEY',
] as const;

export type VenioEnvKey = (typeof VENIO_ENV_KEYS)[number];

/** Which of the three are missing or blank. An empty list means Venio is configured. */
export function missingVenioConfig(env: Record<string, string | undefined>): VenioEnvKey[] {
  return VENIO_ENV_KEYS.filter((k) => !String(env[k] ?? '').trim());
}

export function venioConfigured(env: Record<string, string | undefined>): boolean {
  return missingVenioConfig(env).length === 0;
}

/**
 * Said to whoever opened the page. It names what is missing and who can fix it, because
 * "not configured" on its own sends people to look for a fault in the wrong place.
 */
export function venioConfigError(missing: readonly string[]): string {
  if (!missing.length) return '';
  const names = missing.join(', ');
  return `Venio is not connected: ${names} ${missing.length === 1 ? 'is' : 'are'} not set on the server. `
    + 'Nothing can be read from Venio until an administrator adds the API credentials.';
}

/**
 * Venio refused us. `invalid_client` means the id and secret we sent are not a client Venio
 * knows — either blank, or wrong, or withdrawn — which is a credential problem, not an outage,
 * and saying "Venio is down" would send someone to wait for it to come back.
 */
export function venioAuthError(status: number, body: string): string {
  const text = String(body ?? '');
  if (/invalid_client/i.test(text)) {
    return 'Venio refused our API credentials (invalid_client). They are either wrong or no longer '
      + 'active. An administrator has to set them again before any Venio page will load.';
  }
  if (status === 401 || status === 403) {
    return 'Venio accepted the credentials but refused this request. The integration account may '
      + 'not have access to this part of Venio.';
  }
  if (status === 429) return 'Venio is rate-limiting us. Try again in a minute.';
  if (status >= 500) return 'Venio itself returned an error. This is at their end, not ours.';
  return `Venio refused the sign-in (${status}).`;
}

/** Shown when a request got through the sign-in but the endpoint itself failed. */
export function venioRequestError(what: string, status: number): string {
  if (status === 204) return '';
  if (status === 401 || status === 403) {
    return `Venio refused to return ${what}. The integration account does not have access to it.`;
  }
  if (status >= 500) return `Venio returned an error while fetching ${what}. This is at their end.`;
  return `Venio could not return ${what} (${status}).`;
}

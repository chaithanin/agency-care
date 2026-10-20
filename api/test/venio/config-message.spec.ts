import {
  VENIO_ENV_KEYS, missingVenioConfig, venioAuthError, venioConfigError,
  venioConfigured, venioRequestError,
} from '../../src/venio/venio.rules';

/**
 * Every Venio page answered "Internal server error" because a plain `throw new Error()` in
 * Nest becomes a 500 whose message is replaced. The cause was never our code: the three
 * credentials were never set on the server.
 */
describe('is Venio configured', () => {
  const full = {
    VENIO_CLIENT_ID: 'id', VENIO_CLIENT_SECRET: 'secret', VENIO_SUBSCRIPTION_KEY: 'key',
  };

  it('needs all three values', () => {
    expect([...VENIO_ENV_KEYS]).toEqual([
      'VENIO_CLIENT_ID', 'VENIO_CLIENT_SECRET', 'VENIO_SUBSCRIPTION_KEY',
    ]);
    expect(venioConfigured(full)).toBe(true);
    expect(missingVenioConfig(full)).toEqual([]);
  });

  it('names every missing one, which is what production actually looked like', () => {
    // not one of the three was on the Cloud Run service
    expect(missingVenioConfig({})).toEqual([
      'VENIO_CLIENT_ID', 'VENIO_CLIENT_SECRET', 'VENIO_SUBSCRIPTION_KEY',
    ]);
    expect(venioConfigured({})).toBe(false);
  });

  it('treats a blank or whitespace value as missing', () => {
    // an env var set to "" is how a dropped secret usually looks
    expect(missingVenioConfig({ ...full, VENIO_CLIENT_SECRET: '' })).toEqual(['VENIO_CLIENT_SECRET']);
    expect(missingVenioConfig({ ...full, VENIO_SUBSCRIPTION_KEY: '   ' })).toEqual(['VENIO_SUBSCRIPTION_KEY']);
  });

  it('spots one missing value among three', () => {
    expect(missingVenioConfig({ ...full, VENIO_CLIENT_ID: undefined })).toEqual(['VENIO_CLIENT_ID']);
  });
});

describe('what the page is told', () => {
  it('names the missing values and says who fixes it', () => {
    const m = venioConfigError(['VENIO_CLIENT_ID', 'VENIO_CLIENT_SECRET']);
    expect(m).toContain('VENIO_CLIENT_ID');
    expect(m).toContain('VENIO_CLIENT_SECRET');
    expect(m).toContain('administrator');
    expect(m).not.toContain('Internal server error');
  });

  it('reads as a sentence for one missing value', () => {
    expect(venioConfigError(['VENIO_CLIENT_ID'])).toContain('VENIO_CLIENT_ID is not set');
    expect(venioConfigError(['VENIO_CLIENT_ID', 'VENIO_CLIENT_SECRET'])).toContain('are not set');
  });

  it('says nothing when nothing is missing', () => {
    expect(venioConfigError([])).toBe('');
  });
});

describe('when Venio refuses the sign-in', () => {
  it('calls invalid_client a credential problem, not an outage', () => {
    // the exact body production was getting back
    const m = venioAuthError(400, '{"error":"invalid_client"}');
    expect(m).toContain('invalid_client');
    expect(m).toContain('credentials');
    expect(m).not.toMatch(/down|outage|try again later/i);
  });

  it('separates "we are not allowed" from "the credentials are wrong"', () => {
    expect(venioAuthError(403, 'forbidden')).toContain('not have access');
    expect(venioAuthError(401, 'nope')).toContain('not have access');
  });

  it('says a rate limit is temporary and a 5xx is theirs', () => {
    expect(venioAuthError(429, '')).toMatch(/rate-limiting/i);
    expect(venioAuthError(503, '')).toContain('their end');
  });

  it('still says something useful for a status it has no wording for', () => {
    expect(venioAuthError(418, 'teapot')).toContain('418');
  });
});

describe('when a Venio endpoint fails after signing in', () => {
  it('names what could not be fetched', () => {
    expect(venioRequestError('expenses', 403)).toContain('expenses');
    expect(venioRequestError('deals', 500)).toContain('deals');
  });

  it('treats 204 as no message, because that is Venio saying "nothing here"', () => {
    expect(venioRequestError('expenses', 204)).toBe('');
  });
});

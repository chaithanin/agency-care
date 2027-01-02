import { readFileSync } from 'fs';
import { join } from 'path';
import { MangoClient, mangoNetworkWords } from '../../src/integrations/mango-re/mango-re.client';

/**
 * The Mango sales sync read nothing from 31 Dec 2026 10:00 Bangkok: Mango stopped accepting
 * connections from Google Cloud's shared addresses, and the log said only "fetch failed". The
 * owner chose (2027-01-02) "Fixed address + Mango allows it": the service leaves through Cloud NAT on
 * one reserved address, and a failed connection says what it was.
 */
describe('a Mango connection that fails says why', () => {
  const url = 'https://chaithanin.mangoanywhere.com/production.re/Authentication/LogIn';
  const failed = (code: string, message = 'fetch failed') => Object.assign(new TypeError(message), { cause: { code, message: code } });

  it('names the host, the reason and the code, and the address to allow when it looks blocked', () => {
    const w = mangoNetworkWords(failed('UND_ERR_CONNECT_TIMEOUT'), url);
    expect(w).toBe('Mango: could not reach chaithanin.mangoanywhere.com - no answer within the 10 s connect timeout [UND_ERR_CONNECT_TIMEOUT]. '
      + 'If Mango blocks this server, it must allow the fixed outgoing address agency-care-egress (Cloud NAT).');
    expect(mangoNetworkWords(failed('ECONNREFUSED'), url)).toContain('the connection was refused [ECONNREFUSED]');
  });

  it('tells a name, a cut connection and a certificate apart, with no blocking hint for them', () => {
    expect(mangoNetworkWords(failed('ENOTFOUND'), url)).toBe('Mango: could not reach chaithanin.mangoanywhere.com - its name could not be looked up [ENOTFOUND].');
    expect(mangoNetworkWords(failed('ECONNRESET'), url)).toContain('the connection was cut');
    expect(mangoNetworkWords(failed('UNABLE_TO_VERIFY_LEAF_SIGNATURE'), url)).toContain('its certificate was not accepted [UNABLE_TO_VERIFY_LEAF_SIGNATURE]');
    expect(mangoNetworkWords(new Error('socket hang up'), url)).toBe('Mango: could not reach chaithanin.mangoanywhere.com - socket hang up.');
    expect(mangoNetworkWords(undefined, 'not a url')).toBe('Mango: could not reach not a url - no reason given.');
  });

  it('is what the sync logs instead of "fetch failed"', async () => {
    const real = global.fetch;
    global.fetch = jest.fn().mockRejectedValue(failed('UND_ERR_CONNECT_TIMEOUT')) as unknown as typeof fetch;
    try {
      await expect(new MangoClient('MG1').login('u', 'p')).rejects.toThrow(
        /^Mango: could not reach chaithanin\.mangoanywhere\.com - no answer within the 10 s connect timeout \[UND_ERR_CONNECT_TIMEOUT\]/,
      );
    } finally {
      global.fetch = real;
    }
  });
});

describe('the service keeps its fixed outgoing address on every deploy', () => {
  const ps1 = readFileSync(join(__dirname, '..', '..', '..', 'deploy.ps1'), 'utf8');
  const start = ps1.indexOf('gcloud run deploy $SERVICE `');
  const cmd = ps1.slice(start, ps1.indexOf('--set-secrets $SECRETS', start));

  it('deploys into the default network with all traffic through it (Cloud NAT agency-care-nat)', () => {
    expect(start).toBeGreaterThan(0);
    expect(cmd).toContain('--network default `');
    expect(cmd).toContain('--subnet default `');
    expect(cmd).toContain('--vpc-egress all-traffic `');
    expect(ps1).toContain('agency-care-egress = 34.92.151.157');
  });
});

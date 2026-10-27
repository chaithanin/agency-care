import * as fs from 'fs';
import * as path from 'path';

/**
 * The Gemini relay (owner, 2026-10-27: "ทำให้เลยได้ไหม").
 *
 * Production logged this, four times, the first time anybody asked the assistant a question:
 *
 *     400 FAILED_PRECONDITION — "User location is not supported for the API use."
 *
 * Agency Care runs in asia-east2 (Hong Kong), which is not on the Gemini API's supported list.
 * That single fact explains why no Gemini feature in this project had ever produced a successful
 * call, and why thirty days of logs showed nothing either way.
 *
 * These assertions are about keeping the workaround honest and removable: it must stay a narrow
 * relay rather than becoming a proxy, it must not be reachable by anyone, and it must be possible
 * to switch off with one environment variable the day it is no longer needed.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const RELAY = fs.readFileSync(repo('services', 'gemini-relay', 'index.js'), 'utf8');
const CALL = fs.readFileSync(repo('api', 'src', 'assistant', 'gemini-call.ts'), 'utf8');
const SVC = fs.readFileSync(repo('api', 'src', 'assistant', 'assistant.service.ts'), 'utf8');
const DEPLOY = fs.readFileSync(repo('deploy.ps1'), 'utf8');

describe('the relay is narrow, not a proxy', () => {
  it('serves exactly one route, and refuses everything else', () => {
    expect(RELAY).toMatch(/req\.url !== '\/generate'/);
    expect(RELAY).toMatch(/'not found'/);
  });

  it('calls one upstream and nothing the caller names', () => {
    // a relay that forwards to a URL from the request body is an open proxy with extra steps
    expect(RELAY).toMatch(/const UPSTREAM = 'https:\/\/generativelanguage\.googleapis\.com/);
    expect(RELAY).not.toMatch(/body\.(url|upstream|endpoint|host)/);
  });

  it('refuses a model id it does not recognise', () => {
    expect(RELAY).toMatch(/const ALLOWED_MODEL = /);
    expect(RELAY).toMatch(/'model not allowed'/);
  });

  it('caps the request body rather than reading whatever arrives', () => {
    expect(RELAY).toMatch(/raw\.length > 200_000/);
  });

  it('has no dependencies to drift or patch', () => {
    const pkg = JSON.parse(fs.readFileSync(repo('services', 'gemini-relay', 'package.json'), 'utf8'));
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.devDependencies ?? {}).toEqual({});
  });
});

describe('who may call it', () => {
  it('nobody, unless Cloud Run has already checked their token', () => {
    // deployed --no-allow-unauthenticated, so the platform refuses before index.js runs; there is
    // no token checking in the file because there is nothing left to check
    expect(RELAY).toMatch(/--no-allow-unauthenticated|no token checking here/);
    expect(RELAY).not.toMatch(/jwt\.verify|jsonwebtoken/);
  });

  it('the application presents an identity token from the metadata server', () => {
    expect(CALL).toMatch(/metadata\.google\.internal/);
    expect(CALL).toMatch(/'Metadata-Flavor': 'Google'/);
    expect(CALL).toMatch(/audience=\$\{encodeURIComponent\(audience\)\}/);
  });

  it('and still works on a developer machine, where there is no metadata server', () => {
    // Thailand is on the supported list, so a developer calls Gemini directly and never sees this
    expect(CALL).toMatch(/Not on Cloud Run/);
    expect(SVC).toMatch(/const relay = this\.config\.get<string>\('GEMINI_RELAY_URL'\)/);
    expect(SVC).toMatch(/relay\s*\n?\s*\?\s*await askViaRelay/);
  });
});

describe('the error that would have saved a day is not swallowed', () => {
  it('the relay passes the upstream message through', () => {
    expect(RELAY).toMatch(/data\?\.error\?\.message/);
  });

  it('and the caller throws with it rather than a tidy replacement', () => {
    expect(CALL).toMatch(/throw new Error\(data\.error \?\? `relay \$\{r\.status\}`\)/);
  });

  it('the service logs the model and the failure text', () => {
    expect(SVC).toMatch(/assistant call failed with \$\{model\}/);
  });
});

describe('it can be switched off the day it is not needed', () => {
  it('one environment variable, set in deploy.ps1', () => {
    expect(DEPLOY).toMatch(/GEMINI_RELAY_URL=https:\/\/gemini-relay-[\w.-]+\.run\.app/);
  });

  it('and the reason it exists is written where somebody will find it', () => {
    // the next person to read deploy.ps1 should not have to rediscover a region restriction
    expect(DEPLOY).toMatch(/User location is not supported/);
    expect(fs.existsSync(repo('services', 'gemini-relay', 'README.md'))).toBe(true);
  });
});

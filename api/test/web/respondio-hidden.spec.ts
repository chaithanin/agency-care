import * as fs from 'fs';
import * as path from 'path';

/**
 * Every surface that shows respond.io, hidden together (owner, 2026-10-26).
 *
 * The failure to guard against is a surface somebody forgot. Hiding four of five is not hiding it,
 * and the one left is where it shows up in a screenshot a week later. So this names every place,
 * and the list is the specification.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => fs.readFileSync(repo(...p), 'utf8');

const APP = read('web', 'src', 'App.tsx');
const LAYOUT = read('web', 'src', 'components', 'Layout.tsx');
const CUSTOMER = read('web', 'src', 'pages', 'CustomerDetailPage.tsx');
const HUB = read('web', 'src', 'pages', 'ReportsHub.tsx');
const CTX = read('web', 'src', 'auth', 'AuthContext.tsx');
const RIO_CTRL = read('api', 'src', 'respondio', 'respondio.controller.ts');
const OMNI_CTRL = read('api', 'src', 'omnichannel', 'omnichannel.controller.ts');
const AUTH_SVC = read('api', 'src', 'auth', 'auth.service.ts');

describe('the server is the fence', () => {
  it('every respond.io route is behind the guard', () => {
    // hiding the menu leaves the URLs reachable from an open tab, a bookmark or a cached bundle
    expect(RIO_CTRL).toMatch(/@UseGuards\(RespondIoHiddenGuard\)/);
    expect(RIO_CTRL).toMatch(/from '\.\.\/common\/feature-hidden\.guard'/);
  });

  it('and so is Omnichannel, which reads respond.io\'s mirror tables', () => {
    expect(OMNI_CTRL).toMatch(/@UseGuards\(JwtAuthGuard, RespondIoHiddenGuard\)/);
  });

  it('the flags are published on /auth/me, which the web already reads on boot', () => {
    expect(AUTH_SVC).toMatch(/features: featureFlags\(\)/);
  });
});

describe('the web hides every surface', () => {
  it('the Conversations menu entry', () => {
    expect(LAYOUT).toMatch(/hidden: !featureOn\(user, 'respondIo'\)/);
    // and the filter that actually drops it — in every place the menu is read: the menu, its search,
    // and the pages + Add in the phone's page bar may offer a request on (2026-12-29)
    expect(LAYOUT.match(/!\(it as \{ hidden\?: boolean \}\)\.hidden/g)).toHaveLength(3);
  });

  it('the /conversations and /settings/respondio routes', () => {
    expect(APP).toMatch(/featureOn\(user, 'respondIo'\) && \([\s\S]{0,120}?path="\/conversations"/);
    expect(APP).toMatch(/featureOn\(user, 'respondIo'\) && \([\s\S]{0,140}?path="\/settings\/respondio"/);
  });

  it('the Conversations tab on a customer', () => {
    expect(CUSTOMER).toMatch(/isManager && featureOn\(user, 'respondIo'\)/);
  });

  it('the Omnichannel Overview tab', () => {
    expect(HUB).toMatch(/if \(featureOn\(user, 'omnichannel'\)\)/);
    // the other three tabs are untouched
    for (const k of ['crm360', 'reports', 'kpi']) expect(HUB).toContain(`key: '${k}'`);
  });
});

describe('an unknown flag shows the feature, never hides it', () => {
  it('because the server refuses the data anyway, and a missing flag must not blank a page', () => {
    expect(CTX).toMatch(/user\?\.features\?\.\[key\] !== false/);
  });
});

describe('the switches are set in deploy.ps1, not by hand', () => {
  // `--set-env-vars` REPLACES the whole set, so a var set with a one-off `services update` is
  // dropped by the next deploy — which is exactly how GCS_PRIVATE_BUCKET went missing once
  const deploy = read('deploy.ps1');
  const set = deploy.split('\n').filter((l) => /^\s*\$ENV_VARS\b/.test(l)).join('\n');

  it('respond.io is shown (asked for on 2026-12-08), and the file says how to hide it again', () => {
    expect(set).not.toContain('RESPONDIO_HIDDEN');
    expect(deploy).toMatch(/To hide it again, add\s+# ",RESPONDIO_HIDDEN=true" to ENV_VARS here and deploy/);
  });

  it('making leads from it is a switch of its own, and the file says how to turn it off', () => {
    expect(set).toContain('$ENV_VARS += ",RESPONDIO_CREATE_LEADS=true"');
    expect(deploy).toMatch(/To turn it off, delete the line\s+# and deploy/);
  });
});

describe('nothing was deleted', () => {
  it('the pages and the API are still there, so turning it back on is one flag', () => {
    expect(fs.existsSync(repo('web', 'src', 'pages', 'ConversationsPage.tsx'))).toBe(true);
    expect(fs.existsSync(repo('web', 'src', 'pages', 'RespondIoSettingsPage.tsx'))).toBe(true);
    expect(fs.existsSync(repo('api', 'src', 'respondio', 'respondio.service.ts'))).toBe(true);
  });

  it('and the sync keeps running, so coming back shows a history and not a gap', () => {
    // the rollup cron is deliberately NOT gated — mirroring continues while the UI is dark
    const rollup = read('api', 'src', 'omnichannel', 'omnichannel-rollup.service.ts');
    expect(rollup).not.toMatch(/RESPONDIO_HIDDEN|respondIoHidden/);
  });
});

import * as fs from 'fs';
import * as path from 'path';

/**
 * A stopped integration has to say so on the screen that depends on it.
 *
 * SureMDM has been refusing this instance's credentials since 21 October. The server handles that
 * well: it latches after the first refusal so an hourly job does not hammer a door that cannot
 * open, and `credentialsRejectedMessage` names the remedy rather than the symptom — add a new
 * version of the secret and deploy, because Cloud Run reads secrets only when an instance starts.
 *
 * `/calls/suremdm/status` has returned all of that since it was built. The Calls page never asked.
 * So the only sign on screen was call history quietly not growing, and pressing Sync produced a
 * generic failure with a hint — "check that SUREMDM_* env vars are set" — that is wrong in exactly
 * this case: the variables are set, the password behind one of them has expired.
 *
 * The one place it said so was the Cloud Run log.
 */
const PAGE = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'CallsPage.tsx'), 'utf8');
const SERVICE = fs.readFileSync(
  path.join(__dirname, '..', '..', 'src', 'calling', 'calling.service.ts'), 'utf8');

describe('the page asks whether the integration is working', () => {
  it('reads the status the server has always offered', () => {
    expect(PAGE).toMatch(/api\.get\('\/calls\/suremdm\/status'\)/);
  });

  it('the server still answers with all three parts', () => {
    expect(SERVICE).toMatch(/credentialsRejected: this\.sure\.credentialsRejected/);
    expect(SERVICE).toMatch(/credentialsRejectedSince:/);
    expect(SERVICE).toMatch(/credentialsRejectedMessage:/);
  });

  it('re-asks after a manual sync, whether it worked or not', () => {
    // pressing Sync is exactly when somebody is trying to find out
    const fn = PAGE.slice(PAGE.indexOf('const syncSure = async'));
    const body = fn.slice(0, fn.indexOf('\n  const '));
    expect([...body.matchAll(/loadSureStatus\(\)/g)]).toHaveLength(2);
  });
});

describe('what it says when it is broken', () => {
  it('leads with the consequence, not the mechanism', () => {
    expect(PAGE).toMatch(/Call history has stopped syncing/);
  });

  it('carries the server’s own message, which names the remedy', () => {
    expect(PAGE).toMatch(/\{sure\.credentialsRejectedMessage\}/);
  });

  it('says since when', () => {
    expect(PAGE).toMatch(/credentialsRejectedSince/);
  });

  it('cannot be dismissed', () => {
    // it is true until somebody deploys; a banner people can wave away is how a stopped sync
    // goes unnoticed for another week
    const banner = PAGE.slice(PAGE.indexOf('sure?.credentialsRejected'));
    const end = banner.indexOf('</Alert>');
    expect(banner.slice(0, end)).not.toMatch(/onClose/);
  });
});

describe('and it no longer guesses at the wrong cause', () => {
  it('the hint about unset environment variables is no longer shown', () => {
    // the variables are set; the password behind one of them expired. (The phrase still appears
    // once — in the comment explaining why it went — so this pins the line that displayed it.)
    expect(PAGE).not.toMatch(/setErr\([^)]*env vars are set/);
    expect(PAGE).toMatch(/setErr\(errMsg\(e\) \|\| 'SureMDM sync failed\.'\)/);
  });
});

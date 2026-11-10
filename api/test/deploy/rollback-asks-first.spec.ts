import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Rolling production back has to ask first (2026-11-10).
 *
 * ── What happened ───────────────────────────────────────────────────────────
 *
 * Production was rolled back by accident. Nothing was wrong with the build: #317 had been
 * deployed as a canary, verified, and cut over. Minutes later `/api/health` was answering the
 * previous revision again.
 *
 * The cause was not a mistake of judgement, it was the shape of the tool. `deploy.ps1` ends by
 * printing a ready-made `update-traffic` line, and every cutover note repeated it with "to roll
 * back: the same command with the previous revision name". So a complete, correct, destructive
 * command sat in the scrollback one Enter away, and running it asked nothing, showed nothing
 * about what was serving, and said nothing about what would stop being served.
 *
 * `rollback.ps1` is that command with the missing parts added: read the live state first, print
 * both revisions WITH their commit stamps, and refuse to move anything until the target revision
 * name is typed out in full.
 *
 * ── What these pin ──────────────────────────────────────────────────────────
 *
 *   1. There is no way to skip the question. A `-Yes` or `-Force` switch would rebuild the exact
 *      hazard - `rollback.ps1 -Yes` in a scrollback is the one-liner again, wearing a safer name.
 *   2. The confirmation is the revision NAME, not "y". A stray Enter, a held key or a terminal
 *      replaying a line cannot produce that string.
 *   3. The gate sits BEFORE the traffic call, not beside it.
 *   4. `--to-latest` appears nowhere - the rule deploy.ps1 has carried since a wrong build took
 *      production.
 *   5. deploy.ps1 no longer teaches the habit that caused this.
 *   6. Both files stay ASCII with no BOM. PowerShell 5.1 reads a BOM-less .ps1 as ANSI, so one
 *      non-ASCII character makes the script die at parse time - which for a rollback tool means
 *      it fails exactly when it is needed.
 *
 * Every path except the traffic call itself was exercised against the live service before this
 * was written: the proposal, an unknown `-To`, a `-To` that is already serving, `-DryRun`, and a
 * confirmation that does not match (traffic was re-read afterwards and was untouched).
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const ROLLBACK_PATH = repo('rollback.ps1');
const DEPLOY_PATH = repo('deploy.ps1');

const raw = (p: string) => readFileSync(p);
const text = (p: string) => readFileSync(p, 'utf8');

/** Comments in both scripts discuss the incident at length; assertions must not land on prose. */
const strip = (t: string) => t.replace(/^\s*#.*$/gm, '');

const ROLLBACK = text(ROLLBACK_PATH);
const CODE = strip(ROLLBACK);
const DEPLOY = text(DEPLOY_PATH);

const at = (hay: string, needle: string) => {
  const i = hay.indexOf(needle);
  expect(i).toBeGreaterThan(-1);
  return i;
};

describe('CONTROL — the files are real and the comment stripper left the code', () => {
  it('rollback.ps1 is a script, not a stub', () => {
    expect(ROLLBACK.length).toBeGreaterThan(3000);
    expect(CODE).toContain('param(');
    expect(CODE).toContain('gcloud run services update-traffic');
  });

  it('and stripping removed the comments it was meant to', () => {
    // The header explains the incident. If this text survived, every assertion below could be
    // satisfied by a sentence about the code rather than by the code.
    expect(ROLLBACK).toContain('rolled back by accident');
    expect(CODE).not.toContain('rolled back by accident');
  });
});

describe('the question cannot be skipped', () => {
  it('there is no -Yes, -Force or -Confirm:$false escape hatch', () => {
    const params = CODE.slice(at(CODE, 'param('), at(CODE, 'param(') + 400);
    for (const flag of ['Yes', 'Force', 'NonInteractive', 'Quiet']) {
      expect(params).not.toContain(flag);
    }
  });

  it('CONTROL — and the switches it DOES take are still there', () => {
    // Otherwise the assertion above would pass on an empty or mis-sliced param block.
    const params = CODE.slice(at(CODE, 'param('), at(CODE, 'param(') + 400);
    expect(params).toContain('$To');
    expect(params).toContain('[switch]$DryRun');
  });

  it('-DryRun exits before it can ask or switch, so it cannot change anything', () => {
    expect(at(CODE, 'if ($DryRun)')).toBeLessThan(at(CODE, 'Read-Host'));
    expect(at(CODE, 'if ($DryRun)')).toBeLessThan(at(CODE, 'gcloud run services update-traffic'));
  });
});

describe('the confirmation is the revision name, not a keystroke', () => {
  it('the answer is compared against the target revision', () => {
    expect(CODE).toContain('$answer = Read-Host "confirm"');
    expect(CODE).toContain('if ($answer -ne $target)');
  });

  it('and nothing accepts a bare y/yes', () => {
    // Either comparison direction: `-eq "y"` opens a second accepted answer, `-ne "y"` widens
    // the accept branch to include it. An earlier draft of this test only looked for `-eq` and
    // a `-ne "y"` mutation walked straight past it.
    expect(CODE).not.toMatch(/-(eq|ne)\s*["']y(es)?["']/i);
  });

  it('no interactive terminal is a REFUSAL, not a crash and not a pass', () => {
    // Read-Host throws rather than returning empty when there is no console. Without the catch
    // the script still would not switch, but it would look like a failure instead of a decision.
    // Anchored on the confirmation block, not on the first `try {` in the file — that one is
    // the health read, and matching it would have made this assertion meaningless.
    const i = at(CODE, '$answer = $null');
    const block = CODE.slice(i, i + 260);
    expect(block).toContain('try {');
    expect(block).toContain('Read-Host');
    expect(block).toContain('} catch {');
    expect(CODE).toContain('No interactive terminal');
    // and the refusal leaves by the door, not by falling through to the switch
    expect(at(CODE, 'No interactive terminal')).toBeLessThan(at(CODE, 'gcloud run services update-traffic'));
  });
});

describe('the gate is before the traffic call', () => {
  it('confirmation, then switch — in that order', () => {
    expect(at(CODE, 'Read-Host')).toBeLessThan(at(CODE, 'gcloud run services update-traffic'));
    expect(at(CODE, 'if ($answer -ne $target)')).toBeLessThan(at(CODE, 'gcloud run services update-traffic'));
  });

  it('exactly one traffic call, so there is no second ungated path', () => {
    expect(CODE.match(/gcloud run services update-traffic/g) ?? []).toHaveLength(1);
  });

  it('it is pinned, never --to-latest', () => {
    expect(CODE).toContain('--to-revisions');
    // CODE, not ROLLBACK: the header warns against `--to-latest` by name, and that sentence
    // should stay. What must not exist is a line that runs it.
    expect(CODE).not.toContain('--to-latest');
    expect(ROLLBACK).toContain('--to-latest'); // CONTROL: the warning is still written down
  });

  it('a split refuses rather than guessing which way is "back"', () => {
    expect(at(CODE, 'if ($serving.Count -gt 1)')).toBeLessThan(at(CODE, 'gcloud run services update-traffic'));
    expect(CODE).toContain('will not guess');
  });
});

describe('it shows what is about to be lost', () => {
  it('both revisions are printed with their build stamps, not just their names', () => {
    expect(CODE).toContain('function Get-Commit');
    expect(CODE).toContain('COMMIT_SHA');
    expect(CODE).toContain('$currentCommit');
    expect(CODE).toContain('$targetCommit');
  });

  it('and it says plainly that a rollback does not undo the database', () => {
    // The thing people assume a rollback does and it does not. Migrations run at boot here.
    expect(CODE).toContain('does NOT undo database changes');
  });

  it('an inferred target is labelled as an inference', () => {
    // Cloud Run does not record what served before; proposing the previous revision by
    // creation time is a guess and must not be presented as a fact.
    expect(CODE).toContain('$inferred');
    expect(CODE).toContain('Cloud Run does not record what');
  });
});

describe('deploy.ps1 no longer teaches the habit that caused this', () => {
  it('it points at rollback.ps1 instead of at another traffic one-liner', () => {
    expect(DEPLOY).toContain('.\\rollback.ps1');
    expect(DEPLOY).not.toContain('To roll back: the same command with the previous revision name.');
  });

  it('CONTROL — it still prints the CUTOVER command, which is a different thing', () => {
    // Cutting over forward is reviewed and deliberate; it is the ROLLBACK shortcut that was
    // the hazard. Removing both would be over-correcting.
    expect(DEPLOY).toContain('--to-revisions $REV=100 --remove-tags $TAG');
  });
});

describe('both scripts survive PowerShell 5.1', () => {
  it.each([['rollback.ps1', ROLLBACK_PATH], ['deploy.ps1', DEPLOY_PATH]])(
    '%s is ASCII with no BOM',
    (_name, path) => {
      const buf = raw(path);
      // A BOM-less .ps1 is read as ANSI by 5.1, so a single non-ASCII byte breaks the parse
      // before any command runs — for a rollback tool, at the worst possible moment.
      expect(buf.slice(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false);
      expect([...buf].filter((b) => b > 127)).toEqual([]);
    },
  );

  it('and use no syntax 5.1 lacks', () => {
    // No pipeline chain operators, no ternary, no null-coalescing — all parse errors in 5.1.
    expect(CODE).not.toContain('&&');
    expect(CODE).not.toContain('||');
    expect(CODE).not.toMatch(/\?\?/);
  });

  it('CONTROL — that check can see the file at all', () => {
    expect([...raw(ROLLBACK_PATH)].length).toBeGreaterThan(3000);
  });
});

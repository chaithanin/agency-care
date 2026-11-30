import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * A PowerShell function named like a built-in alias never runs (2026-11-30).
 *
 * staging/create-staging.ps1 wrapped gcloud in `function Gc`. `gc` is the built-in alias of
 * Get-Content, and PowerShell resolves an alias BEFORE a function of the same name, so the first
 * real run stopped at step 1 with Get-Content complaining about gcloud's arguments. Nothing had been
 * created, but nothing could be either. This keeps every repo script clear of the built-in aliases.
 */
const root = join(__dirname, '..', '..', '..');
const SCRIPTS = ['staging/create-staging.ps1', 'deploy.ps1', 'rollback.ps1'].filter((p) => existsSync(join(root, p)));

// Windows PowerShell 5.1 built-in aliases (Get-Alias), lower-cased.
const ALIASES = new Set(('% ? ac asnp cat cd chdir clc clear clhy cli clp cls clv cnsn compare copy cp cpi cpp curl cvpa dbp del diff ' +
  'dir dnsn ebp echo epal epcsv epsn erase etsn exsn fc fhx fl foreach ft fw gal gbp gc gcb gci gcm gcs gdr ghy gi gjb gl gm ' +
  'gmo gp gps gpv group gsn gsnp gsv gu gv gwmi h history icm iex ihy ii ipal ipcsv ipmo ipsn irm ise iwmi iwr kill lp ls man ' +
  'md measure mi mount move mp mv nal ndr ni nmo npssc nsn nv ogv oh popd ps pushd pwd r rbp rcjb rcsn rd rdr ren ri rjb rm ' +
  'rmdir rmo rni rnp rp rsn rsnp rujb rv rvpa rwmi sajb sal saps sasv sbp sc select set shcm si sl sleep sls sort sp spjb spps ' +
  'spsv start sujb sv swmi tee trcm type wget where wjb write').split(/\s+/));

describe('no repo PowerShell function is shadowed by a built-in alias', () => {
  it('finds the scripts, so the check cannot pass on nothing', () => {
    expect(SCRIPTS).toContain('staging/create-staging.ps1');
  });

  it.each(SCRIPTS)('%s', (p) => {
    const src = readFileSync(join(root, p), 'utf8');
    const names = [...src.matchAll(/^\s*function\s+([A-Za-z0-9_-]+)/gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => ALIASES.has(n.toLowerCase()))).toEqual([]);
  });

  it('staging creates the tables BEFORE the service starts (the app reads them at boot)', () => {
    const src = readFileSync(join(root, 'staging', 'create-staging.ps1'), 'utf8');
    const build = src.indexOf('gcloud builds submit . --tag $IMG');
    const schema = src.indexOf('Run-Job "$SERVICE-schema"');
    const deploy = src.indexOf('gcloud run deploy $SERVICE --image $IMG');
    expect(build).toBeGreaterThan(-1);
    expect(build).toBeLessThan(schema);
    expect(schema).toBeLessThan(deploy);
    expect(src).not.toMatch(/gcloud run deploy \$SERVICE --source \. --project[^\n]*--service-account/);
    // the whole schema, not the migrations folder: production grew tables outside it
    expect(src).toContain('Run-Job "$SERVICE-schema" "npx" "prisma,db,push,--skip-generate"');
    expect(src).not.toContain('"prisma,migrate,deploy"');
  });

  it('the staging script calls gcloud through the renamed helper only', () => {
    const src = readFileSync(join(root, 'staging', 'create-staging.ps1'), 'utf8');
    expect(src).toMatch(/^function Invoke-Gcloud \{/m);
    expect(src).not.toMatch(/\(Gc[ @]/);
  });
});

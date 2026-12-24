/**
 * Generates the deploy guide as two Word files:
 *
 *   docs/Agency-Care-Deploy-Steps-TH.docx   Thai
 *   docs/Agency-Care-Deploy-Steps-EN.docx   English
 *
 * Run from the repository root:  node docs/build-deploy-guide-docx.js
 * Needs the `docx` npm package. It is not a dependency of this repo, so install it somewhere and
 * point NODE_PATH there, e.g.  NODE_PATH="$(npm root -g)" node docs/build-deploy-guide-docx.js
 *
 * Both languages are built from the same list of sections below, each text written as
 * L('<Thai>', '<English>'), so the two files cannot drift apart: change a step in one place.
 * The steps follow deploy.ps1 and rollback.ps1. When either script changes, check this guide too.
 */
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType,
  BorderStyle, AlignmentType, LevelFormat, HeadingLevel, Header, Footer, PageNumber,
} = require('docx');

const FONT = 'Leelawadee UI'; // has Thai and Latin glyphs, ships with Windows
const MONO_FONT = { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: 'Consolas', cs: FONT };
const BLUE = '1F3A5F';
const GREY = '5B6573';
const SVC = '--project gtg-crm-499607 --region asia-east2';
const CANARY = 'https://canary---agency-care-oohrdxzlwq-df.a.run.app';

function build(lang) {
  const L = (th, en) => (lang === 'th' ? th : en);
  const numberingConfigs = [{
    reference: 'bullets',
    levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 425, hanging: 283 } } } }],
  }];

  // ---------- helpers ----------
  // Inline markup: `code` and **bold**.
  function runs(text, base = {}) {
    const parts = [];
    const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
    let last = 0; let m;
    while ((m = re.exec(text))) {
      if (m.index > last) parts.push(new TextRun({ text: text.slice(last, m.index), ...base }));
      const tok = m[0];
      if (tok.startsWith('`')) parts.push(new TextRun({ ...base, text: tok.slice(1, -1), font: MONO_FONT, size: 19 }));
      else parts.push(new TextRun({ text: tok.slice(2, -2), bold: true, ...base }));
      last = m.index + tok.length;
    }
    if (last < text.length) parts.push(new TextRun({ text: text.slice(last), ...base }));
    return parts;
  }
  // Word draws Thai inside a Consolas run with a tiny fallback font, so Thai stretches get their own run.
  function monoRuns(line) {
    return line.split(/([\u0E00-\u0E7F][\u0E00-\u0E7F ]*)/).filter((t) => t.length).map((t) =>
      (/[\u0E00-\u0E7F]/.test(t) ? new TextRun({ text: t, font: FONT, size: 19 }) : new TextRun({ text: t, font: MONO_FONT, size: 19 })));
  }
  const p = (text, opts = {}) => new Paragraph({ children: runs(text, opts.run), spacing: { after: 120 }, ...opts.para });
  // A paragraph that introduces the code block after it: kept on the same page as that block.
  const lead = (text) => p(text, { para: { keepNext: true } });
  const h1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(text)] });
  const h2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(text)] });
  const bullet = (text) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, children: runs(text), spacing: { after: 60 } });
  let listId = 0;
  function numbered(items) {
    const ref = `steps-${++listId}`;
    numberingConfigs.push({ reference: ref, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.',
      alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 425, hanging: 340 } } } }] });
    return items.map((t) => new Paragraph({ numbering: { reference: ref, level: 0 }, children: runs(t), spacing: { after: 60 } }));
  }
  // A code block: one shaded paragraph per line, kept together on one page.
  function code(text) {
    const lines = text.split('\n');
    return lines.map((line, i) => new Paragraph({
      children: monoRuns(line.length ? line : ' '),
      shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F1F3F6' },
      border: { left: { style: BorderStyle.SINGLE, size: 18, color: '8A9BB0', space: 6 } },
      indent: { left: 170 },
      spacing: { before: i === 0 ? 60 : 0, after: i === lines.length - 1 ? 160 : 0, line: 260 },
      keepNext: i < lines.length - 1,
      keepLines: true,
    }));
  }
  // Lines of a code block with their # comments lined up in one column.
  const commented = (pairs) => {
    const w = Math.max(...pairs.map(([c]) => c.length)) + 3;
    return pairs.map(([c, note]) => c.padEnd(w) + '# ' + note).join('\n');
  };
  function note(label, text, fill = 'FFF4E5', edge = 'E69A28') {
    return new Paragraph({
      children: [new TextRun({ text: label + '  ', bold: true }), ...runs(text)],
      shading: { type: ShadingType.CLEAR, color: 'auto', fill },
      border: { left: { style: BorderStyle.SINGLE, size: 24, color: edge, space: 8 } },
      indent: { left: 170, right: 170 },
      spacing: { before: 80, after: 160 },
    });
  }
  const info = (label, text) => note(label, text, 'EAF2FB', '4A7FB5');
  const danger = (label, text) => note(label, text, 'FDECEC', 'C0392B');
  const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: 'C9D1DB' };
  const borders = { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder };
  function table(widths, header, rows, { together = false } = {}) {
    const mk = (cells, isHead, last) => new TableRow({
      tableHeader: isHead,
      cantSplit: true,
      children: cells.map((c, i) => new TableCell({
        width: { size: widths[i], type: WidthType.DXA },
        borders,
        shading: isHead ? { type: ShadingType.CLEAR, color: 'auto', fill: 'E3E9F1' } : undefined,
        margins: { top: 70, bottom: 70, left: 110, right: 110 },
        children: [new Paragraph({ children: runs(String(c), isHead ? { bold: true } : {}), spacing: { after: 30 }, keepNext: together && !last })],
      })),
    });
    return new Table({
      width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
      columnWidths: widths,
      rows: [mk(header, true, false), ...rows.map((r, i) => mk(r, false, i === rows.length - 1))],
    });
  }
  const gap = () => new Paragraph({ children: [], spacing: { after: 80 } });

  // ---------- content ----------
  const title = L('ขั้นตอน Deploy Agency Care', 'How to deploy Agency Care');
  const body = [];
  const YES = (what) => L(`ใช่ (${what})`, `Yes (${what})`);
  const READ = L('ไม่ต้อง (อ่านอย่างเดียว)', 'No (read-only)');

  body.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(title)] }));
  body.push(p('Cloud Run · service `agency-care` · project `gtg-crm-499607` · region `asia-east2`', { run: { color: GREY } }));
  body.push(p(L('ฉบับวันที่ 24 ธันวาคม 2026', 'Version of 24 December 2026'), { run: { color: GREY }, para: { spacing: { after: 240 } } }));
  body.push(p(L(
    'เอกสารนี้อธิบายวิธีนำโค้ดที่ merge แล้วขึ้น production อย่างปลอดภัย โดยขึ้นเป็น canary ที่ยังไม่รับ traffic ก่อน ตรวจ 4 ข้อ ขออนุมัติ แล้วจึงสลับ traffic และบอกวิธีย้อนกลับถ้ามีปัญหา',
    'This guide shows how to put merged code on production safely. The code first goes up as a canary that takes no traffic. It is checked in 4 ways and approved, and only then does traffic move to it. The guide also shows how to roll back if something goes wrong.')));

  // 1. overview
  body.push(h1(L('1. ภาพรวม', '1. Overview')));
  body.push(table([700, 5938, 3000], [L('ขั้น', 'Step'), L('ทำอะไร', 'What happens'), L('ต้องได้อนุมัติก่อน', 'Approval needed first')], [
    ['1', L('เปิด PR เข้า trunk รอ CI ผ่าน แล้ว merge', 'Open a PR into the trunk, wait for CI to pass, then merge'), YES('push, PR, merge')],
    ['2', L('ดูสถานะ production และสร้าง worktree สะอาดจาก merge commit', 'Look at production and make a clean worktree of the merge commit'), READ],
    ['3', L('รัน `deploy.ps1` ได้ canary ที่รับ traffic 0%', 'Run `deploy.ps1` to get a canary at 0% traffic'), YES('deploy')],
    ['4', L('ตรวจ canary 4 ข้อ: version, routes, logs, bundle', 'Run the 4 canary checks: version, routes, logs, bundle'), READ],
    ['5', L('สลับ traffic 100% ไป revision ใหม่', 'Move 100% of traffic to the new revision'), YES(L('สลับ traffic', 'traffic switch'))],
    ['6', L('ตรวจ production หลังสลับ และจด revision สำหรับย้อนกลับ', 'Check production after the switch and note the rollback revision'), READ],
    ['7', L('ถ้ามีปัญหา: ย้อนกลับด้วย `rollback.ps1`', 'If something is wrong: roll back with `rollback.ps1`'), YES(L('สลับ traffic', 'traffic switch'))],
  ]));
  body.push(gap());
  body.push(h2(L('ข้อมูลที่ใช้บ่อย', 'Quick reference')));
  body.push(table([2600, 7038], [L('รายการ', 'Item'), L('ค่า', 'Value')], [
    ['Production', '`https://agency.chaithanin.com`'],
    [L('Canary (tag canary)', 'Canary (tag canary)'), '`' + CANARY + '`'],
    [L('ตรวจ version', 'Version check'), L('`/api/health` ตอบ `commit` = COMMIT_SHA ที่ deploy.ps1 ประทับไว้', '`/api/health` returns `commit` = the COMMIT_SHA that deploy.ps1 stamped')],
    [L('Trunk ที่ใช้ build', 'Trunk to build from'), L('`feat/all-appointments-clean-on-118a2e2` (ไม่ใช่ `main`)', '`feat/all-appointments-clean-on-118a2e2` (not `main`)')],
    [L('สคริปต์', 'Scripts'), L('`deploy.ps1` (ขึ้น canary)  ·  `rollback.ps1` (ย้อนกลับ)', '`deploy.ps1` (canary)  ·  `rollback.ps1` (roll back)')],
    [L('ฐานข้อมูล', 'Database'), L('Cloud SQL `agency-care-db` · migration รันตอน app เริ่ม (CREATE ... IF NOT EXISTS)', 'Cloud SQL `agency-care-db` · migrations run when the app starts (CREATE ... IF NOT EXISTS)')],
  ]));

  // 2. rules
  body.push(h1(L('2. กฎที่ต้องทำตามทุกครั้ง', '2. Rules for every deploy')));
  [
    L('**Build จาก trunk เท่านั้น** ห้าม build จาก `main` เมื่อ 12 ธ.ค. มี revision ที่ build จาก `main` ขึ้น production แล้วหายไป 21 env (Zoho, respond.io, Meta, Mango ฯลฯ) ราว 30 นาที',
      '**Build from the trunk only.** Never build from `main`. On 12 Dec a revision built from `main` reached production and ran for about 30 minutes without 21 env vars (Zoho, respond.io, Meta, Mango and others).'),
    L('**Deploy ด้วย deploy.ps1 เท่านั้น** ห้ามสั่ง `gcloud run deploy` เอง เพราะ `--set-env-vars` และ `--set-secrets` แทนที่ทั้งชุด ตัวไหนไม่อยู่ในคำสั่งจะหายจาก revision ใหม่',
      '**Deploy with deploy.ps1 only.** Never run `gcloud run deploy` by hand. `--set-env-vars` and `--set-secrets` replace the whole set, so anything left off the command is missing from the new revision.'),
    L('**Deploy จาก worktree สะอาดของ merge commit** ไม่ใช่โฟลเดอร์ทำงานหลัก ซึ่งมีไฟล์ที่ไม่ได้ commit (รวมสคริปต์ที่เกี่ยวกับ secret) และจะถูกอัปโหลดไปด้วย',
      '**Deploy from a clean worktree of the merge commit,** not the main working folder. That folder holds uncommitted files (including secret-related scripts), and they would be uploaded too.'),
    L('**ห้ามใช้ --to-latest** สลับ traffic แบบระบุชื่อ revision เสมอ',
      '**Never use --to-latest.** Always switch traffic to a named revision.'),
    L('**ขออนุมัติทุกครั้ง** ก่อน push, เปิด PR, merge, deploy และสลับ traffic การอนุมัติครั้งหนึ่งใช้ได้กับงานนั้นครั้งเดียว',
      '**Get approval every time** before a push, a PR, a merge, a deploy or a traffic switch. One approval covers that one action only.'),
    L('**Schema ใหม่ต้องได้อนุมัติ** ตารางหรือคอลัมน์ใหม่ต้องเป็นแบบเพิ่มเท่านั้น (additive) ห้ามลบหรือแก้ข้อมูลเดิมใน production',
      '**New schema needs approval.** New tables and columns must be additive only. Never delete or change existing production data.'),
    L('**มี canary tag เดียว** ก่อน deploy หรือสลับ ให้ดูว่าไม่มีใครกำลัง deploy อยู่ `deploy.ps1` จะคืน traffic เป็นแบบที่เห็นก่อน build ถ้ามีคนสลับ traffic ระหว่างนั้น การสลับนั้นจะถูกย้อนกลับ',
      '**There is only one canary tag.** Before you deploy or switch, make sure nobody else is deploying. `deploy.ps1` puts traffic back the way it was before its build, so a switch made during someone else\'s deploy is undone.'),
    L('**Canary ที่ 0% ยังรันงานตามเวลา (scheduled jobs) บนฐานข้อมูล production** สลับกับ revision ที่ live ถ้างานใหม่เขียนข้อมูล ต้องแจ้งก่อน deploy',
      '**A canary at 0% still runs the scheduled jobs on the production database,** taking turns with the live revision. If a new job writes data, say so before you deploy.'),
    L('**ห้ามพิมพ์ค่า secret** ลงในเอกสาร แชท หรือ log', '**Never write a secret value** into a document, a chat or a log.'),
  ].forEach((t) => body.push(bullet(t)));

  // 3. prerequisites
  body.push(h1(L('3. สิ่งที่ต้องมีในเครื่อง', '3. What the computer needs')));
  body.push(bullet(L('Google Cloud SDK (`gcloud`) login แล้ว และตั้ง project `gtg-crm-499607`', 'Google Cloud SDK (`gcloud`), signed in, with project `gtg-crm-499607` set')));
  body.push(bullet(L('GitHub CLI (`gh`) login เป็นบัญชี `chaithanin` ซึ่งเห็น repo `chaithanin/agency-care`', 'GitHub CLI (`gh`), signed in as `chaithanin`, which can see `chaithanin/agency-care`')));
  body.push(bullet(L('Git และ Windows PowerShell (สคริปต์เขียนให้ PowerShell 5.1)', 'Git and Windows PowerShell (the scripts are written for PowerShell 5.1)')));
  body.push(lead(L('ถ้าเปิด PowerShell ก่อนติดตั้ง SDK ให้เพิ่ม path ก่อนรันสคริปต์ เพราะ `deploy.ps1` เรียก `gcloud` ตรง ๆ:',
    'If PowerShell was opened before the SDK was installed, add it to the path first, because `deploy.ps1` calls plain `gcloud`:')));
  body.push(...code('$env:Path = "$env:LOCALAPPDATA\\Google\\Cloud SDK\\google-cloud-sdk\\bin;$env:Path"\ngcloud config get-value project'));

  // step 1
  body.push(h1(L('ขั้นที่ 1  เปิด PR และ merge', 'Step 1  Open the PR and merge')));
  body.push(...numbered([
    L('Commit งานบน branch ของตัวเอง แล้ว push', 'Commit the work on its own branch and push it'),
    L('เปิด PR โดยตั้ง base เป็น trunk', 'Open a PR with the trunk as its base'),
    L('รอ CI job `test` ผ่าน (ประมาณ 3–10 นาที)', 'Wait for the CI job `test` to pass (about 3–10 minutes)'),
    L('Merge แล้วจด SHA ของ merge commit ไว้ใช้ในขั้นต่อไป', 'Merge, and note the merge commit SHA for the next steps'),
  ]));
  body.push(...code('gh pr create --base feat/all-appointments-clean-on-118a2e2 --title "..." --body-file pr.md\ngh pr checks <PR-number>\ngh pr merge <PR-number> --merge\ngh pr view <PR-number> --json mergeCommit --jq .mergeCommit.oid'));

  // step 2
  body.push(h1(L('ขั้นที่ 2  ดูสถานะ production และเตรียม worktree', 'Step 2  Look at production and prepare a worktree')));
  body.push(h2(L('2.1 ดูว่าตอนนี้อะไรรับ traffic อยู่', '2.1 See what is serving now')));
  body.push(lead(L('จดชื่อ revision ที่รับ traffic อยู่ไว้ นี่คือ revision ที่จะใช้ย้อนกลับ และดูว่ามี build ของคนอื่นกำลังรันอยู่หรือไม่',
    'Note the revision that is serving traffic: it is your rollback revision. Also check that nobody else has a build running.')));
  body.push(...code(`gcloud run services describe agency-care ${SVC} --format="value(status.traffic)"\ngcloud builds list ${SVC} --limit 5\n(Invoke-RestMethod https://agency.chaithanin.com/api/health).commit`));
  body.push(lead(L('ตรวจว่าโค้ดของ revision ที่ live อยู่ (ค่า `commit` ด้านบน) อยู่ใน trunk แล้ว ไม่อย่างนั้นการ deploy จะทำให้ของที่ live อยู่หายไป:',
    'Check that the live revision\'s code (the `commit` above) is already in the trunk. If it is not, the deploy would remove what is live now:')));
  body.push(...code('git fetch origin\ngit merge-base --is-ancestor <live-commit> origin/feat/all-appointments-clean-on-118a2e2\n' +
    commented([['$LASTEXITCODE', L('0 = อยู่ใน trunk แล้ว', '0 = already in the trunk')]])));
  body.push(h2(L('2.2 สร้าง worktree สะอาดจาก merge commit', '2.2 Make a clean worktree of the merge commit')));
  body.push(...code('cd D:\\github\\agency-care\ngit worktree add --detach D:\\github\\_deploy-agency-<sha8> <merge-sha>\ncd D:\\github\\_deploy-agency-<sha8>\ngit log -1 --oneline\n' +
    commented([['git status --short', L('ต้องว่าง', 'must print nothing')]])));
  body.push(info(L('หมายเหตุ', 'Note'), L(
    '`<sha8>` คือ 8 ตัวแรกของ merge commit เช่น `_deploy-agency-0760f5d7` ไม่ต้องติดตั้ง package ใน worktree นี้ เพราะ Cloud Build จะ build จาก Dockerfile เอง',
    '`<sha8>` is the first 8 characters of the merge commit, e.g. `_deploy-agency-0760f5d7`. No packages need installing in this worktree: Cloud Build builds from the Dockerfile.')));

  // step 3
  body.push(h1(L('ขั้นที่ 3  Deploy เป็น canary (0%)', 'Step 3  Deploy a canary (0%)')));
  body.push(lead(L('รันจากโฟลเดอร์ worktree เท่านั้น สคริปต์จะไม่ทำงานถ้ารันจากโฟลเดอร์อื่น',
    'Run it from the worktree folder. The script refuses to run from any other folder.')));
  body.push(...code('cd D:\\github\\_deploy-agency-<sha8>\n.\\deploy.ps1'));
  body.push(lead(L('สิ่งที่ `deploy.ps1` ทำ ตามลำดับ:', 'What `deploy.ps1` does, in order:')));
  body.push(...numbered([
    L('ตรวจ secret ที่จำเป็นทุกตัว ถ้าขาดตัวใด หรือมีแต่ไม่มี version ที่ enabled จะหยุดก่อน deploy',
      'Checks every required secret. If one is missing, or has no enabled version, it stops before deploying'),
    L('ประทับ `COMMIT_SHA` ลงใน revision (ถ้ามีไฟล์ต่างจาก HEAD จะต่อท้ายด้วย `-dirty`)',
      'Stamps `COMMIT_SHA` on the revision (with `-dirty` added when files differ from HEAD)'),
    L('จดการแบ่ง traffic ก่อน build', 'Notes the traffic split before the build'),
    L('Build และสร้าง revision ใหม่ด้วย `--no-traffic --tag canary` (รับ traffic 0%)',
      'Builds and creates the new revision with `--no-traffic --tag canary` (0% traffic)'),
    L('ตรวจว่า traffic ไม่ถูกเปลี่ยน ถ้าเปลี่ยนจะคืนให้เอง', 'Checks that traffic did not move, and puts it back if it did'),
    L('พิมพ์ชื่อ revision ใหม่ และคำสั่งสลับ traffic ที่ระบุ revision แล้ว', 'Prints the new revision name and the pinned traffic-switch command'),
  ]));
  body.push(info(L('ทางเลือก', 'Option'), L(
    '`.\\deploy.ps1 -RunMigrationJob` จะรันการเปลี่ยนฐานข้อมูลเป็น Cloud Run job แยก (`agency-care-migrate`) แล้วให้ revision ใหม่ข้าม migration ตอนเริ่ม ถ้าไม่ใส่ ทุก instance จะรัน migration ตอนเริ่มเหมือนเดิม',
    '`.\\deploy.ps1 -RunMigrationJob` runs the database changes as a separate Cloud Run job (`agency-care-migrate`), and the new revision skips them at startup. Without it, every instance runs the migrations at startup, as before.')));

  // step 4
  body.push(h1(L('ขั้นที่ 4  ตรวจ canary 4 ข้อ', 'Step 4  The 4 canary checks')));
  body.push(p(L('ถ้าข้อใดไม่ผ่าน **ห้ามสลับ traffic** ให้รายงานผลแทน', 'If any check fails, **do not switch traffic**. Report the result instead.')));
  body.push(table([500, 2300, 6838], ['#', L('ตรวจอะไร', 'Check'), L('ผ่านเมื่อ', 'Passes when')], [
    ['1', 'Version', L('เรียก `/api/health` บน canary 40 ครั้ง ทุกครั้งได้ `commit` เป็น merge commit (การเรียกนี้ยังช่วยปลุกให้ migration ทำงานจนเสร็จด้วย)',
      '`/api/health` on the canary, called 40 times, returns the merge commit as `commit` every time (the calls also keep it awake until the migrations finish)')],
    ['2', 'Routes', L('GET route ที่ไม่มี parameter ทุกตัวตอบ status code เหมือนกันทั้งบน canary และ production (route ใหม่ใต้ controller ที่มี `GET :id` จะตอบ 401 ทั้งสองฝั่ง จึงใช้พิสูจน์ไม่ได้)',
      'Every GET route without parameters answers the same status code on the canary and on production (a new route under a controller with `GET :id` answers 401 on both, so it proves nothing)')],
    ['3', L('Logs และ env', 'Logs and env'), L('มีบรรทัด "tables ready" ไม่มี log ระดับ ERROR ของ revision ใหม่ ไม่มี error ใหม่ใน Cloud SQL log และชื่อ env/secret ครบเท่ากับ revision ที่ live (ณ 22 ธ.ค. = 51 ชื่อ)',
      'The "tables ready" line is there, the new revision has no ERROR logs, Cloud SQL shows no new errors, and the env/secret names match the live revision (51 names on 22 Dec)')],
    ['4', 'Bundle', L('ข้อความใหม่ของหน้าเว็บอยู่ในไฟล์ JS ของ canary (หน้าเว็บโหลดแบบ lazy จึงต้องค้นในไฟล์ chunk ไม่ใช่เฉพาะไฟล์หลัก)',
      'The new page text is in the canary\'s JS files (pages load lazily, so search the chunk files, not only the main file)')],
  ]));
  body.push(gap());
  body.push(h2(L('คำสั่งตัวอย่าง', 'Example commands')));
  body.push(lead(L('**1) Version** ต้องเห็นบรรทัดเดียว Count = 40:', '**1) Version.** Expect one line with Count = 40:')));
  body.push(...code(`$canary = "${CANARY}"\n1..40 | ForEach-Object { (Invoke-RestMethod "$canary/api/health").commit } | Group-Object | Select-Object Count, Name`));
  body.push(lead(L('**2) Routes** เทียบทีละ route (ทำกับทุก GET route ที่ไม่มี parameter):', '**2) Routes.** Compare one route at a time (do it for every GET route without parameters):')));
  body.push(...code('curl.exe -s -o NUL -w "%{http_code}" "$canary/api/<route>"\ncurl.exe -s -o NUL -w "%{http_code}" https://agency.chaithanin.com/api/<route>'));
  body.push(lead(L('**3) Logs และ env** (ถ้า PowerShell ทำให้ filter เพี้ยน ให้รันใน Git Bash):', '**3) Logs and env** (if PowerShell garbles a filter, run it in Git Bash):')));
  body.push(...code(`gcloud run services logs read agency-care ${SVC} | Select-String 'tables ready'\ngcloud logging read "resource.type=cloud_run_revision AND resource.labels.revision_name=<REV> AND severity>=ERROR" --project gtg-crm-499607 --freshness=1h --limit 20\ngcloud logging read "resource.type=cloudsql_database AND textPayload:ERROR" --project gtg-crm-499607 --freshness=1h --limit 50\ngcloud run revisions describe <REV> ${SVC} --format="value(spec.containers[0].env[].name)"\ngcloud run revisions describe <LIVE-REV> ${SVC} --format="value(spec.containers[0].env[].name)"`));
  body.push(note(L('ระวัง', 'Watch out'), L(
    'บรรทัด "tables ready" ไม่ได้พิสูจน์ว่าทุกคำสั่ง DDL สำเร็จ เพราะทุกคำสั่งตอนเริ่มมี `.catch(() => {})` ต้องดู Cloud SQL log ประกอบ error "constraint ... already exists" ประมาณ 32 บรรทัดต่อการเริ่มหนึ่งครั้งถือว่าปกติ',
    'The "tables ready" line does not prove every DDL statement worked, because each startup statement ends in `.catch(() => {})`. Read the Cloud SQL log as well. About 32 "constraint ... already exists" errors per startup are normal.')));
  body.push(p(L('**4) Bundle** ค้นข้อความใหม่ในไฟล์ JS ที่ canary เสิร์ฟ หรือเปิดหน้าที่เปลี่ยนบน canary โดยไม่บันทึกข้อมูลใด ๆ',
    '**4) Bundle.** Search the JS files the canary serves for the new text, or open the changed page on the canary without saving anything.')));

  // step 5
  body.push(h1(L('ขั้นที่ 5  ขออนุมัติ แล้วสลับ traffic', 'Step 5  Get approval, then switch traffic')));
  body.push(lead(L('ส่งผลตรวจทั้ง 4 ข้อให้ผู้อนุมัติ เมื่อได้คำว่า "ใช่" แล้วจึงสลับ โดยระบุชื่อ revision ใหม่:',
    'Send the 4 check results to the approver. Only after a clear "yes", switch to the new revision by name:')));
  body.push(...code(`gcloud run services update-traffic agency-care ${SVC} --to-revisions <REV>=100 --remove-tags canary`));
  body.push(note(L('ห้าม', 'Never'), L('ใช้ `--to-latest` และห้ามสลับไป revision ที่มีชื่อ env น้อยกว่า revision ที่ live อยู่',
    'use `--to-latest`, and never switch to a revision with fewer env names than the live one.')));

  // step 6
  body.push(h1(L('ขั้นที่ 6  ตรวจ production หลังสลับ (อ่านอย่างเดียว)', 'Step 6  Check production after the switch (read-only)')));
  body.push(...numbered([
    L('Traffic 100% อยู่ที่ revision ใหม่ และไม่มี tag canary ค้าง', 'Traffic is 100% on the new revision, and no canary tag is left'),
    L('`/api/health` บน `agency.chaithanin.com` 40 ครั้ง ได้ merge commit ทุกครั้ง', '`/api/health` on `agency.chaithanin.com`, called 40 times, returns the merge commit every time'),
    L('Log ของ revision ใหม่ตั้งแต่เวลาสลับ: ไม่มี 5xx ไม่มี ERROR ไม่มี error ของ Cloud SQL', 'The new revision\'s logs since the switch show no 5xx, no ERROR and no Cloud SQL errors'),
    L('เปิดหน้าที่เปลี่ยนใน browser ที่ login แล้ว ดูอย่างเดียว ไม่บันทึกอะไร', 'Open the changed page in a signed-in browser and look only; save nothing'),
    L('รายงานผล พร้อมชื่อ revision เดิมสำหรับย้อนกลับ', 'Report the result, with the previous revision as the rollback target'),
  ]));
  body.push(...code(`gcloud run services describe agency-care ${SVC} --format="value(status.traffic)"\n$prod = "https://agency.chaithanin.com"\n1..40 | ForEach-Object { (Invoke-RestMethod "$prod/api/health").commit } | Group-Object | Select-Object Count, Name\ngcloud logging read "resource.type=cloud_run_revision AND resource.labels.revision_name=<REV> AND (severity>=ERROR OR httpRequest.status>=500)" --project gtg-crm-499607 --freshness=30m --limit 20`));

  // step 7
  body.push(h1(L('ขั้นที่ 7  ย้อนกลับ (Rollback)', 'Step 7  Roll back')));
  body.push(danger(L('ก่อนย้อนกลับ', 'Before rolling back'), L(
    'ถ้าจะย้อนไป `agency-care-01501-zuw` หรือเก่ากว่า (ก่อน PR #514) ต้องยกเลิกประกาศ LINE ที่อยู่ในสถานะ scheduled หรือ approved ก่อน เพราะโค้ดเก่าจะส่งประกาศนั้นถึงพนักงานทุกคน',
    'to `agency-care-01501-zuw` or older (before PR #514), cancel every LINE announcement that is scheduled or approved first. The old code would send them to all staff.')));
  body.push(lead(L(
    'ใช้ `rollback.ps1` ซึ่งอ่านสถานะจริงก่อน แสดง revision และ commit ทั้งสองฝั่ง และจะไม่สลับจนกว่าจะพิมพ์ชื่อ revision เต็ม (ไม่มีตัวเลือก -Yes หรือ -Force โดยตั้งใจ):',
    'Use `rollback.ps1`. It reads the live state first, shows the revision and commit on both sides, and moves nothing until you type the revision name in full (there is deliberately no -Yes or -Force):')));
  body.push(...code(commented([
    ['.\\rollback.ps1 -DryRun', L('ดูว่าจะทำอะไร ไม่เปลี่ยนอะไร', 'shows what it would do, changes nothing')],
    ['.\\rollback.ps1', L('เสนอ revision ก่อนหน้า แล้วถามก่อนสลับ', 'proposes the previous revision, asks first')],
    ['.\\rollback.ps1 -To agency-care-01608-meb', L('ย้อนไป revision ที่ระบุ', 'rolls back to the named revision')],
  ])));
  body.push(p(L('คอลัมน์หรือตารางที่เพิ่มไว้ (additive) ไม่ต้องลบตอนย้อนกลับ โค้ดเก่าจะไม่สนใจมัน',
    'Added (additive) columns and tables do not need removing when you roll back: the old code ignores them.')));

  // troubleshooting
  body.push(h1(L('ปัญหาที่เจอบ่อย', 'Common problems')));
  body.push(table([3300, 3000, 3338], [L('อาการ', 'What you see'), L('สาเหตุ', 'Cause'), L('ทำอย่างไร', 'What to do')], [
    ['"Run this from its own folder - nothing was deployed."', L('รันสคริปต์จากโฟลเดอร์อื่น', 'The script was run from another folder'), L('`cd` ไปโฟลเดอร์ worktree แล้วรันใหม่', '`cd` to the worktree folder and run it again')],
    ['"Stopping before deploy - N required secret(s) missing"', L('secret ที่จำเป็นไม่มี หรือไม่มี version ที่ enabled', 'A required secret is missing or has no enabled version'), L('เพิ่ม version ของ secret ใน Secret Manager แล้วรันใหม่', 'Add a version to the secret in Secret Manager and run again')],
    ['"Deploy failed - no new revision was created"', L('Build ล้ม', 'The build failed'), L('`gcloud builds list --project gtg-crm-499607 --region asia-east2 --limit 1` แล้วเปิด log ของ build', 'Run `gcloud builds list --project gtg-crm-499607 --region asia-east2 --limit 1` and open the build log')],
    [L('คำสั่ง deploy หยุดกลางทาง (exit 4)', 'The deploy command stops part-way (exit 4)'), L('ยังไม่ทราบสาเหตุ build อาจสำเร็จแต่ไม่มี revision ใหม่', 'Cause unknown; the build may succeed with no new revision'), L('ดู traffic, รายการ revision และ `gcloud builds list` แล้วรัน `deploy.ps1` ใหม่', 'Check traffic, the revision list and `gcloud builds list`, then run `deploy.ps1` again')],
    ['"!! THE DEPLOY MOVED LIVE TRAFFIC"', L('Traffic ถูกเปลี่ยนระหว่าง deploy', 'Traffic moved during the deploy'), L('สคริปต์คืนให้เอง ถ้าขึ้น "RESTORE FAILED" ให้รันคำสั่งที่สคริปต์พิมพ์ทันที', 'The script puts it back. If it says "RESTORE FAILED", run the command it prints at once')],
    [L('Revision ถูกประทับ `-dirty`', 'The revision is stamped `-dirty`'), L('มีไฟล์ต่างจาก HEAD', 'Files differ from HEAD'), L('Deploy ใหม่จาก worktree สะอาด', 'Deploy again from a clean worktree')],
    [L('`gcloud` ใน Git Bash ล้มเพราะ path มีช่องว่าง', '`gcloud` fails in Git Bash because the path has a space'), L('สคริปต์ `gcloud` อ่าน path ที่มีช่องว่างไม่ได้', 'The `gcloud` script cannot handle the space'), L('ใช้ PowerShell หรือเรียกผ่าน python ที่มากับ SDK', 'Use PowerShell, or call it through the Python bundled with the SDK')],
  ]));

  // current state
  body.push(h1(L('สถานะล่าสุด (22 ธ.ค. 2026 16:02 น.)', 'Current state (22 Dec 2026, 16:02 Bangkok time)')));
  body.push(table([3300, 6338], [L('รายการ', 'Item'), L('ค่า', 'Value')], [
    [L('Revision ที่รับ traffic', 'Serving revision'), '`agency-care-01610-xib` (100%)'],
    ['Commit', L('trunk `0760f5d7` (co-seller #622 และ table columns #621)', 'trunk `0760f5d7` (co-seller #622 and table columns #621)')],
    [L('Revision สำหรับย้อนกลับ', 'Rollback revision'), '`agency-care-01608-meb`'],
  ], { together: true }));
  body.push(gap());
  body.push(p(L('เมื่อ deploy เสร็จและไม่ต้องย้อนกลับแล้ว ลบ worktree ที่ใช้ deploy ได้ด้วย `git worktree remove D:\\github\\_deploy-agency-<sha8>`',
    'Once the deploy is done and no rollback is needed, remove the deploy worktree with `git worktree remove D:\\github\\_deploy-agency-<sha8>`.'), { run: { color: GREY } }));

  // ---------- document ----------
  return new Document({
    creator: 'Agency Care',
    title,
    styles: {
      default: { document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { line: 288 } } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', next: 'Normal',
          run: { font: FONT, size: 40, bold: true, color: BLUE },
          paragraph: { spacing: { before: 0, after: 80 }, keepNext: true } },
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { font: FONT, size: 30, bold: true, color: BLUE },
          paragraph: { spacing: { before: 360, after: 140 }, keepNext: true, outlineLevel: 0,
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'C9D1DB', space: 4 } } } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { font: FONT, size: 25, bold: true, color: BLUE },
          paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
      ],
    },
    numbering: { config: numberingConfigs },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT,
        children: [new TextRun({ text: L('Agency Care · ขั้นตอน Deploy', 'Agency Care · Deploy guide'), size: 18, color: GREY })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER,
        children: [new TextRun({ children: [L('หน้า ', 'Page '), PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES], size: 18, color: GREY })] })] }) },
      children: body,
    }],
  });
}

(async () => {
  for (const [lang, file] of [['th', 'Agency-Care-Deploy-Steps-TH.docx'], ['en', 'Agency-Care-Deploy-Steps-EN.docx']]) {
    const out = path.join(__dirname, file);
    fs.writeFileSync(out, await Packer.toBuffer(build(lang)));
    console.log('wrote', path.relative(process.cwd(), out));
  }
})();

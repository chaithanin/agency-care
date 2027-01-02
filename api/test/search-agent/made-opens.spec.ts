import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MADE_HINT, MADE_OPEN, madeLink, taskMade, visitMade, type Made, type MadeKind, type SavedThing,
} from '../../../web/src/components/search/agentTypes';

/**
 * What the chat made opens (owner, 2027-01-01, trying the chat on production): "if I click in the task
 * after you add it it open for me the task place and I can edit and add more info to the task".
 *
 * After Confirm, the chat line keeps what was made (its kind and id only) and shows it as one big row;
 * a tap opens its own page - the task page, the visit, the activity, a new agency's profile - where it
 * is edited and added to. It leaves the box as every card does, so Back comes back to the chat.
 */

const ROOT = join(__dirname, '..', '..', '..');
const web = (p: string) => readFileSync(join(ROOT, 'web', 'src', p), 'utf8');
const answer = web('components/search/AgentAnswer.tsx');
const palette = web('components/CommandPalette.tsx');
const visitForm = web('components/AddVisitDialog.tsx');
const app = web('App.tsx');

const KINDS: MadeKind[] = ['task', 'office_visit', 'activity', 'agency'];
const made = (kind: MadeKind, id: unknown): Made => ({ kind, id: id as string, title: 'x' });

describe('each thing the chat made opens its own page', () => {
  it('a task opens the task page, where it is edited and added to', () => {
    expect(madeLink(made('task', 'cmtask1'))).toBe('/management/tasks/cmtask1');
  });
  it('an office visit opens in Office Visits, an activity on its page, a new agency on its profile', () => {
    expect(madeLink(made('office_visit', 'ov1'))).toBe('/office-visits?open=ov1');
    expect(madeLink(made('activity', 'vp1'))).toBe('/visits/vp1');
    expect(madeLink(made('agency', 'ag1'))).toBe('/agencies/ag1');
  });
  it('control: every link is a route of the app for the people who get it', () => {
    // the task page is in both halves of the routes: managers' and everyone else's
    expect(app.match(/<Route path="\/management\/tasks\/:id" element=\{<TaskDetailPage \/>\} \/>/g)).toHaveLength(2);
    expect(app.match(/path="\/office-visits"/g)).toHaveLength(2);
    expect(app).toContain('<Route path="/visits/:id" element={<VisitDetailPage />} />');
    // the agency profile is a managers' page only, hence the agency row for them only (below)
    expect(app.match(/<Route path="\/agencies\/:id" element=\{<AgencyDetailPage \/>\} \/>/g)).toHaveLength(1);
    // the same places the rest of the app opens them
    expect(web('components/MessageTask.tsx')).toContain('to={`/management/tasks/${task.id}`}');
    expect(web('components/WorkList.tsx')).toContain('`/office-visits?open=${r.recordId}`');
  });
  it('every kind says what a tap does, in English', () => {
    for (const k of KINDS) {
      expect(MADE_OPEN[k]).toMatch(/^Open the /);
      expect(MADE_HINT[k].length).toBeGreaterThan(5);
      expect(`${MADE_OPEN[k]} ${MADE_HINT[k]}`).not.toMatch(/[\u0E00-\u0E7F]/);
    }
  });
  it('NEGATIVE: an id cannot take the link anywhere else', () => {
    expect(madeLink(made('task', '../../settings'))).toBe('/management/tasks/..%2F..%2Fsettings');
    expect(madeLink(made('office_visit', 'v1&open=x#y'))).toBe('/office-visits?open=v1%26open%3Dx%23y');
    expect(madeLink(made('activity', 'https://evil.example'))).toBe('/visits/https%3A%2F%2Fevil.example');
    for (const k of KINDS) {
      const link = madeLink(made(k, '//evil.example/x?y'))!;
      expect(link.startsWith('/')).toBe(true);
      expect(link.startsWith('//')).toBe(false);
      expect(link).not.toContain('evil.example/');
    }
  });
  it('NEGATIVE: no id, a blank id, a number, or a kind it does not know gives no link', () => {
    expect(madeLink(made('task', ''))).toBeNull();
    expect(madeLink(made('task', '   '))).toBeNull();
    expect(madeLink(made('task', 42))).toBeNull();
    expect(madeLink(made('task', null))).toBeNull();
    expect(madeLink(made('deal' as MadeKind, 'd1'))).toBeNull();
    expect(madeLink(made('user' as MadeKind, 'u1'))).toBeNull();
    expect(madeLink(undefined as unknown as Made)).toBeNull();
  });
});

describe('what Confirm made is what the server answered', () => {
  it('a task: the task POST /tasks answered with, by its own title', () => {
    expect(taskMade({ id: 't1', title: 'Call Khun A about the deposit' }, 'Call Khun A'))
      .toEqual([{ kind: 'task', id: 't1', title: 'Call Khun A about the deposit' }]);
    // a task answered without a title keeps the one the chat showed
    expect(taskMade({ id: 't1' }, 'Call Khun A')).toEqual([{ kind: 'task', id: 't1', title: 'Call Khun A' }]);
  });
  it('NEGATIVE: a repeating task (a count, no task), no answer, or an id that is not text makes no row', () => {
    expect(taskMade({ created: 4 } as { id?: unknown }, 'x')).toEqual([]);
    expect(taskMade(undefined, 'x')).toEqual([]);
    expect(taskMade({ id: 7 }, 'x')).toEqual([]);
    expect(taskMade({ id: '  ' }, 'x')).toEqual([]);
  });
  const visit: SavedThing = { kind: 'office_visit', id: 'ov1', title: 'Agency visits us · Sun Estate', agency: { id: 'ag9', name: 'Sun Estate' } };
  it('Add information: the visit or activity it saved, and a new agency for someone who can open it', () => {
    expect(visitMade({ kind: 'activity', id: 'vp1', title: 'Call' }, false)).toEqual([{ kind: 'activity', id: 'vp1', title: 'Call' }]);
    expect(visitMade(visit, true)).toEqual([
      { kind: 'office_visit', id: 'ov1', title: 'Agency visits us · Sun Estate' },
      { kind: 'agency', id: 'ag9', title: 'Sun Estate' },
    ]);
  });
  it('NEGATIVE: a seller gets the visit but no agency row (their app has no agency page)', () => {
    expect(visitMade(visit, false)).toEqual([{ kind: 'office_visit', id: 'ov1', title: 'Agency visits us · Sun Estate' }]);
  });
  it('NEGATIVE: nothing saved, no id, or a kind the form does not make gives no row', () => {
    expect(visitMade(undefined, true)).toEqual([]);
    expect(visitMade({ ...visit, id: '' }, true)).toEqual([]);
    expect(visitMade({ ...visit, kind: 'task' as SavedThing['kind'] }, true)).toEqual([]);
  });
});

describe('the chat keeps it and shows it as a row to tap', () => {
  it('Confirm, Edit, Update and Add information each settle with what they made', () => {
    expect(answer).toContain("onDone('confirmed', taskMade(data, a.body.title));");
    expect(answer).toContain("onCreated={(m) => { toast.success('Task added.'); onDone('confirmed', taskMade(m, a.body.title)); }}");
    expect(answer).toContain("onChanged={() => onDone('confirmed', [{ kind: 'task', id: a.taskId, title: a.title }])}");
    expect(answer).toContain("onSaved={(saved) => { setForm(false); onDone('confirmed', visitMade(saved, isAboveSales(user))); }}");
  });
  it('the line keeps it, so Back to the chat still shows it', () => {
    expect(palette).toContain("{ ...l, done, ...(made?.length ? { made } : {}) }");
    expect(palette).toContain('made={l.made} onDone={(d, made) => settle(l.id, d, made)} go={goFromChat}');
    expect(palette).toMatch(/sessionStorage\.setItem\(CHAT_KEY, JSON\.stringify\(lines\.slice\(-40\)\)\)/);
  });
  it('a tap opens it the way every card of the chat opens its page, so Back comes back to the chat', () => {
    expect(answer).toMatch(/<ButtonBase onClick=\{\(\) => go\(link\)\} aria-label=\{`\$\{MADE_OPEN\[m\.kind\]\}: \$\{m\.title\}`\}/);
    expect(palette).toMatch(/sessionStorage\.setItem\(RESUME_KEY, '1'\); \} catch \{[^}]*\}\s*onClose\(\);\s*navigate\(link\);/);
  });
  it('the row is big enough for a finger and its title wraps rather than hides', () => {
    expect(answer).toMatch(/width: '100%', minHeight: 56/);
    expect(answer).toMatch(/WebkitLineClamp: 2/);
  });
  it('NEGATIVE: a cancelled action shows nothing to open', () => {
    expect(answer).toContain("{done === 'confirmed' && made?.map((m) => <MadeItem key={`${m.kind}-${m.id}`} m={m} go={go} />)}");
  });
  it('NEGATIVE: the row opens only madeLink\'s fixed places, never a link from the reply', () => {
    const item = answer.slice(answer.indexOf('function MadeItem'), answer.indexOf('const ACTION_TITLE'));
    expect(item).toContain('const link = madeLink(m);');
    expect(item).not.toMatch(/reply|\.link\b|\.path\b/);
  });
});

describe('Add information says what it saved, and its activity opens once', () => {
  it('an office visit passes back the id the server gave it', () => {
    expect(visitForm).toContain("const { data: visit } = await api.post<{ id: string }>('/office-visits', {");
    expect(visitForm).toMatch(/onSaved\(visit\?\.id\s*\? \{ kind: 'office_visit', id: visit\.id/);
  });
  it('an activity passes back its id and opens through the chat when the chat opened the form', () => {
    expect(visitForm).toContain("onSaved({ kind: 'activity', id: data.id,");
    expect(visitForm).toContain('(openSaved ?? navigate)(`/visits/${data.id}`);');
    expect(answer).toContain('openSaved={(link) => go(link)} />');
  });
  it('NEGATIVE: the form opens the activity in one place only, so Back is one step', () => {
    expect(visitForm.match(/\/visits\/\$\{data\.id\}/g)).toHaveLength(1);
    expect(visitForm).not.toMatch(/navigate\(`\/visits\//);
  });
  it('control: the other places that open the form still work as before (onSaved takes nothing from them)', () => {
    for (const f of ['components/AgencyVisitsTab.tsx', 'pages/VisitsPage.tsx', 'components/pageBar/AddAnything.tsx']) {
      expect(web(f)).toMatch(/<AddVisitDialog\b[^\n]*onSaved=\{\(\) =>/);
      expect(web(f)).not.toContain('openSaved');
    }
  });
});

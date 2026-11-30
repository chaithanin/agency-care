import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Assign a new task: several people, only myself, and a finish date - from step 2 (owner,
 * 2026-11-30, a screenshot of "Step 2 of 5 - Topic, description and files" with two empty boxes
 * marked beside the files: "need to be able to add few people with this task or only myself, and
 * need to add due date for the task to finish").
 *
 * Several people (step 3) and a due date (step 4) already existed, but step 2 said nothing about
 * them, and step 3 listed only the Management team, so a manager who is not on it could not give a
 * task to themself. The server accepts any employee (management.service.ts assign()), so this is a
 * screen fix: the signed-in person is always first on the list, and step 2 offers "Only me",
 * "Choose one or more people" and a "Finish by" date on the same state the later steps use.
 */
const src = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'management', 'AssignTaskWizard.tsx'), 'utf8');
const step2 = src.slice(src.indexOf('{step === 1 && ('), src.indexOf('{step === 2 && ('));

describe('assigning a task from step 2', () => {
  it('step 2 has Only me, a way to several people, and a finish date', () => {
    expect(step2).toContain('Only me');
    expect(step2).toMatch(/onClick=\{\(\) => setPeople\(\[me\]\)\}/);
    expect(step2).toContain('Choose one or more people');
    expect(step2).toMatch(/onClick=\{\(\) => setStep\(2\)\}/);
    expect(step2).toContain('label="Finish by (due date)"');
    // the same due state step 4 reads, so the two never disagree
    expect(step2).toMatch(/value=\{finalDue\}/);
    expect(step2).toMatch(/setDue\(e\.target\.value \? \{ kind: 'custom', date: e\.target\.value \}/);
  });

  it('the person signed in is on the people list even when not in the Management team', () => {
    expect(src).toMatch(/const meId = user\?\.employee\?\.id \?\? null;/);
    expect(src).toMatch(/team\.find\(\(m\) => m\.employeeId === meId\)/);
    expect(src).toMatch(/const roster: Member\[\] = me \? \[me, \.\.\.team\.filter\(\(m\) => m\.employeeId !== me\.employeeId\)\] : team;/);
    expect(src).toContain('{roster.map((m) => {');
    expect(src).not.toContain('{team.map((m) => {');
  });

  it('picked people can be removed from step 2, and the first stays the lead', () => {
    expect(step2).toMatch(/onDelete=\{\(\) => togglePerson\(m\)\}/);
    expect(step2).toContain("(lead)");
  });
});

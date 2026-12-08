import { readFileSync } from 'fs';
import { join } from 'path';
import { isThisChat, mentionQuery, mentionsIn, splitMentions, tagChoices } from '../../../web/src/utils/recordChat';

/**
 * The chat on a record (owner, 2026-12-08: "box of chat in every record ... and same box of chat to the staff
 * on his task also ... they can tag few people and can send from chat the task").
 */
const web = (p: string) => readFileSync(join(__dirname, '../../../web/src', p), 'utf8').replace(/\r\n/g, '\n');
const count = (text: string, part: string) => text.split(part).length - 1;

describe('tagging', () => {
  it('the word after an @ is the name being looked for, and only there', () => {
    expect(mentionQuery('Please @An', 10)).toEqual({ start: 7, q: 'An' });
    expect(mentionQuery('@', 1)).toEqual({ start: 0, q: '' });
    expect(mentionQuery('Please @An see', 10)).toEqual({ start: 7, q: 'An' });
    expect(mentionQuery('Please @An see', 14)).toBeNull();
    expect(mentionQuery('mail somebody@example', 21)).toBeNull();
  });

  it('several people are tagged in one message; a name taken out again is not', () => {
    const picked = new Map([['u1', 'Ann'], ['u2', 'Daniel Boss'], ['u3', 'Pim']]);
    expect(mentionsIn('@Ann and @Daniel Boss, see this', picked)).toEqual(['u1', 'u2']);
    expect(mentionsIn('nobody', picked)).toEqual([]);
  });

  it('"@Anna" is not also "@Ann"', () => {
    const picked = new Map([['u1', 'Ann'], ['u2', 'Anna']]);
    expect(mentionsIn('@Anna look', picked)).toEqual(['u2']);
    expect(mentionsIn('@Anna @Ann look', picked)).toEqual(['u1', 'u2']);
  });

  it('two people of the same name are both rung only when both are written', () => {
    const picked = new Map([['u1', 'Ann'], ['u2', 'Ann']]);
    expect(mentionsIn('@Ann', picked)).toHaveLength(1);
    expect(mentionsIn('@Ann @Ann', picked)).toEqual(['u1', 'u2']);
  });

  it('Enter takes the first name offered, so a name that starts with the letters comes first', () => {
    const staff = [{ id: 'me', name: 'Andy' }, { id: 'u1', name: 'Pim Manager' }, { id: 'u2', name: 'Ann' }, { id: 'u3', name: 'Mr Anan' }, { id: 'u4', name: null }];
    expect(tagChoices('an', [], staff, ['me']).map((p) => p.name)).toEqual(['Ann', 'Mr Anan', 'Pim Manager']);
    // the people on the record first, and nobody twice
    expect(tagChoices('', [{ id: 'u3', name: 'Mr Anan' }], staff, ['me', 'u2']).map((p) => p.id)).toEqual(['u3', 'u1']);
  });

  it('tags are cut out of the text to be shown in bold, the longest name first', () => {
    expect(splitMentions('Hi @Anna (@Ann)', ['Ann', 'Anna'])).toEqual([
      { text: 'Hi ', tag: false }, { text: '@Anna', tag: true }, { text: ' (', tag: false }, { text: '@Ann', tag: true }, { text: ')', tag: false },
    ]);
    // a name is text, not a pattern
    expect(splitMentions('see @A. (B)', ['A. (B)'])).toEqual([{ text: 'see ', tag: false }, { text: '@A. (B)', tag: true }]);
    expect(splitMentions('plain', [])).toEqual([{ text: 'plain', tag: false }]);
  });
});

describe('a new line shows at once', () => {
  it('only the chat it belongs to reads again', () => {
    const root = { type: 'visit_plan', id: 'p1' };
    expect(isThisChat({ rootType: 'visit_plan', rootId: 'p1' }, root)).toBe(true);
    expect(isThisChat({ rootType: 'office_visit', rootId: 'p1' }, root)).toBe(false);
    expect(isThisChat(undefined, root)).toBe(false);
    expect(isThisChat({ rootType: 'visit_plan', rootId: 'p1' }, null)).toBe(false);
  });
});

describe('where the chat is', () => {
  it('on the activity, on the task, on an office visit and on a record of CRM 360: one component', () => {
    expect(web('pages/VisitDetailPage.tsx')).toContain('<RecordChat type="visit_plan" id={plan.id}');
    expect(web('components/TaskComments.tsx')).toContain('<RecordChat type="task" id={taskId}');
    expect(web('components/OfficeVisitDialog.tsx')).toContain('<RecordChat type="office_visit" id={editFor.id}');
    expect(count(web('pages/Crm360FlowPage.tsx'), '<RecordChat ')).toBe(1);
    expect(web('pages/Crm360FlowPage.tsx')).toContain('<RecordChat type="office_visit" id={v.id}');
  });

  it('somebody tagged from outside the record gets a page with the chat only', () => {
    expect(web('App.tsx')).toContain('<Route path="/record-chat/:type/:id" element={<RecordChatPage />} />');
  });

  it('a message becomes a task through the chat, which checks who may and ties the two', () => {
    expect(web('components/RecordChat.tsx')).toContain('postTo: `/record-chat/${type}/${id}/messages/${m.id}/task`');
  });
});

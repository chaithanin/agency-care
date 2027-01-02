import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The Marketing chat's wiring, read as source (owner, 2027-01-02):
 *  - deploy.ps1 carries the two new AI keys as OPTIONAL secrets, each with its comment, so a deploy
 *    without them still succeeds and their chips say "Not connected yet - add the key";
 *  - the Content item window's bottom bar holds the chat box itself, for a new item and a saved one;
 *  - every page of the Marketing menu shows the chat button.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const DEPLOY = readFileSync(repo('deploy.ps1'), 'utf8');
const WEB = (...p: string[]) => readFileSync(repo('web', 'src', ...p), 'utf8');

describe('deploy.ps1: the AI keys are optional secrets', () => {
  const optional = DEPLOY.slice(DEPLOY.indexOf('$OPTIONAL_SECRETS ='), DEPLOY.indexOf('function Test-SecretExists'));
  const required = DEPLOY.slice(DEPLOY.indexOf('$REQUIRED_SECRETS'), DEPLOY.indexOf('$OPTIONAL_SECRETS ='));

  it('OPENAI_API_KEY from agency-openai-api-key, ANTHROPIC_API_KEY from agency-anthropic-api-key', () => {
    expect(optional).toMatch(/"OPENAI_API_KEY"\s*=\s*@\("agency-openai-api-key"\)/);
    expect(optional).toMatch(/"ANTHROPIC_API_KEY"\s*=\s*@\("agency-anthropic-api-key"\)/);
  });

  it('each with a comment above it, and never required', () => {
    const lines = optional.split('\n');
    for (const name of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) {
      const at = lines.findIndex((l) => l.includes(`"${name}"`));
      expect(lines[at - 1].trim().startsWith('#')).toBe(true);
      expect(required).not.toContain(name);
    }
    expect(optional).toMatch(/Not connected yet - add the key/);
  });

  it('the file stays plain ASCII with LF endings', () => {
    expect(/[^\x00-\x7F]/.test(optional)).toBe(false);
    expect(optional).not.toContain('\r\n');
  });
});

describe('the item window\'s bottom bar has the chat in it', () => {
  const dialog = WEB('pages', 'marketing', 'ContentItemDialog.tsx');
  const footer = dialog.slice(dialog.indexOf('<DialogActions'), dialog.indexOf('</DialogActions>'));
  const bar = WEB('components', 'marketing-chat', 'MarketingChatBar.tsx');

  it('the chat box sits in the bar with the save status, Close and Save', () => {
    expect(footer).toContain('<MarketingChatBar context={chatContext} onFill={fillFromChat} />');
    expect(footer.indexOf('key="empty"')).toBeLessThan(footer.indexOf('<MarketingChatBar'));
    expect(footer.indexOf('<MarketingChatBar')).toBeLessThan(footer.indexOf('>Close</Button>'));
    expect(footer).toMatch(/className="notranslate" translate="no"[^>]*>\s*Save\s*<\/Button>/);
  });

  it('for a new item and a saved one alike: no condition around it', () => {
    const before = footer.slice(0, footer.indexOf('<MarketingChatBar'));
    const lastLine = before.slice(before.lastIndexOf('\n'));
    expect(lastLine.trim()).toBe('');
    expect(footer).not.toMatch(/(item|currentId|id)\s*&&\s*<MarketingChatBar/);
    // the window tells the chat which item: none yet for a new one, and the form as it is now
    expect(dialog).toContain("item: { id: currentId, status: item?.status ?? null, form: pickFill(f as unknown as Record<string, unknown>) }");
  });

  it('it is a box to type in, visible at once, with the AI chip and Send', () => {
    expect(bar).toContain('<InputBase');
    expect(bar).toContain('placeholder="Ask AI to fill this…"');
    expect(bar).toContain('aria-label="Send to the AI"');
    expect(bar).toMatch(/<Chip[\s\S]*label=\{name\}/);
  });

  it('on a phone the status has its own line above the chat; on a computer one row', () => {
    expect(footer).toContain("flexWrap: { xs: 'wrap', md: 'nowrap' }");
    expect(footer).toContain("flex: { xs: '1 0 100%', md: '0 1 auto' }");
    expect(bar).toContain("flex: { xs: '1 0 100%', md: '1 1 auto' }");
  });

  it('it fills the form with Undo and never saves: the fill only calls setF', () => {
    const fill = dialog.slice(dialog.indexOf('const fillFromChat'), dialog.indexOf('const chatContext'));
    expect(fill).toContain('setF(');
    expect(fill).toContain('return () => setF((x) => ({ ...x, ...before }));');
    expect(fill).not.toMatch(/save\(|api\./);
  });
});

describe('the chat button is on every Marketing page', () => {
  const layout = WEB('components', 'Layout.tsx');
  const chat = WEB('components', 'marketing-chat', 'marketingChat.ts');
  const patterns = [...chat.slice(chat.indexOf('export const MARKETING_CHAT_PAGES'), chat.indexOf('export function onMarketingPage')).matchAll(/\/\^(.*?)\(\\\/\|\$\)\//g)]
    .map((m) => new RegExp(`^${m[1]}(\\/|$)`));
  const menu = layout.slice(layout.indexOf('const marketingItems'), layout.indexOf('// Manager menu'));
  const paths = [...menu.matchAll(/to: '([^']+)'/g)].map((m) => m[1]);

  it('Layout mounts it once, beside the other docks', () => {
    expect(layout).toContain("import MarketingChatDock from './marketing-chat/MarketingChatDock';");
    expect(layout).toContain('<MarketingChatDock />');
  });

  it('every path of the Marketing menu is one it shows on', () => {
    expect(patterns.length).toBeGreaterThanOrEqual(4);
    expect(paths).toEqual(expect.arrayContaining(['/marketing/content', '/marketing/seo-ranking', '/social-center', '/social', '/marketing/campaigns']));
    for (const p of paths) expect(patterns.some((re) => re.test(p))).toBe(true);
    // and the Marketing Report, which lives in Reports
    expect(chat).toContain("pathname === '/reports' && new URLSearchParams(search).get('section') === 'marketing'");
  });

  it('it asks the server whether this person may chat before showing', () => {
    const dock = WEB('components', 'marketing-chat', 'MarketingChatDock.tsx');
    expect(dock).toContain('if (!on || !chat.status) return null;');
    expect(chat).toContain("api.get<ChatStatus>('/marketing-chat/status')");
  });
});

describe('the panel', () => {
  const panel = WEB('components', 'marketing-chat', 'MarketingChatPanel.tsx');
  const chat = WEB('components', 'marketing-chat', 'marketingChat.ts');

  it('AI chips at the top; one without its key is disabled and says why', () => {
    expect(panel).toContain('disabled={!p.connected}');
    expect(panel).toContain("Not connected yet - add the key");
    expect(panel.indexOf('role="radiogroup"')).toBeLessThan(panel.indexOf('chat.lines.map'));
  });

  it('phone first: the whole screen on a phone, large type', () => {
    expect(panel).toContain("anchor={phone ? 'bottom' : 'right'}");
    expect(panel).toContain("width: phone ? '100%' : 440, height: '100%'");
    expect(panel).toContain('style: { fontSize: 17 }');
  });

  it('Confirm calls a fixed endpoint per kind, never one from the reply', () => {
    const confirm = chat.slice(chat.indexOf('export async function confirmAction'), chat.indexOf('export function figureText'));
    expect(confirm).toContain("api.post('/marketing-content/items', a.body)");
    expect(confirm).toContain("api.post('/marketing-content/plans', a.body)");
    expect(confirm).toContain("api.post('/tasks', a.body)");
    expect(confirm).toContain("'/marketing-chat/send-to-social', { itemId: a.itemId }");
    expect(confirm).toContain("api.post('/social-center/batches', a.body)");
    expect(confirm).not.toMatch(/api\.(post|patch|put|delete)\(a\./);
  });

  it('a fill goes into the form at once with Undo; every other change waits for Confirm', () => {
    expect(panel).toContain('if (reply.fill) fill(id, reply.fill.fields);');
    expect(panel).toContain('Filled in (not saved yet)');
    expect(panel).toContain('chat.undo(line.id)');
    expect(panel).toContain('await confirmAction(action)');
  });
});

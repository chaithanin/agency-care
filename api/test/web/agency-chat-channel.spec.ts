import { readFileSync } from 'fs';
import { join } from 'path';
import { agencyChats, groupChannel, whatsappUrl } from '../../../web/src/utils/agencyChat';

/**
 * Activity Plan: a column for the agency's chat channel - LINE group, WhatsApp, WeChat - with its
 * logo and link (owner, 2026-12-15).
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const brief = (a: Parameters<typeof agencyChats>[0]) => agencyChats(a).map((c) => [c.channel, c.label, c.url]);

describe('which app a group chat link is', () => {
  it('by its address', () => {
    expect(groupChannel('https://line.me/ti/g/abc')).toBe('line');
    expect(groupChannel('https://lin.ee/xyz')).toBe('line');
    expect(groupChannel('https://chat.whatsapp.com/Kx1')).toBe('whatsapp');
    expect(groupChannel('https://wa.me/66812345678')).toBe('whatsapp');
    expect(groupChannel('https://weixin.qq.com/g/abc')).toBe('wechat');
    expect(groupChannel('https://t.me/somegroup')).toBe('group');
    expect(groupChannel(null)).toBe('group');
    // a look-alike is not LINE
    expect(groupChannel('https://notline.me/x')).toBe('group');
  });
});

describe('a WhatsApp number as a chat link', () => {
  it('its digits on wa.me; a link stays a link; too short or nothing is no link', () => {
    expect(whatsappUrl('+66 81-234-5678')).toBe('https://wa.me/66812345678');
    expect(whatsappUrl('https://wa.me/66812345678')).toBe('https://wa.me/66812345678');
    expect(whatsappUrl('12')).toBeNull();
    expect(whatsappUrl('')).toBeNull();
    expect(whatsappUrl(null)).toBeNull();
  });
});

describe('the agency\'s chat channels', () => {
  it('LINE group, WhatsApp and WeChat - in that order', () => {
    expect(brief({ groupChatLink: 'https://line.me/ti/g/abc', whatsapp: '0812345678', wechat: 'wxid_abc' })).toEqual([
      ['line', 'LINE group', 'https://line.me/ti/g/abc'],
      ['whatsapp', 'WhatsApp', 'https://wa.me/0812345678'],
      ['wechat', 'WeChat', null],
    ]);
  });

  it('without a LINE group: its Official Account, else its LINE id', () => {
    expect(brief({ lineOa: '@worldclass', lineId: 'nok' })).toEqual([['line', 'LINE OA', 'https://line.me/R/ti/p/@worldclass']]);
    expect(brief({ lineId: 'nok' })).toEqual([['line', 'LINE', 'https://line.me/R/ti/p/~nok']]);
  });

  it('a WhatsApp group link is the WhatsApp chat, before the number', () => {
    expect(brief({ groupChatLink: 'https://chat.whatsapp.com/Kx1', whatsapp: '0812345678', lineId: 'nok' })).toEqual([
      ['line', 'LINE', 'https://line.me/R/ti/p/~nok'],
      ['whatsapp', 'WhatsApp group', 'https://chat.whatsapp.com/Kx1'],
    ]);
  });

  it('a WeChat link is opened; a WeChat id is shown to copy', () => {
    expect(brief({ wechat: 'https://u.wechat.com/abc' })).toEqual([['wechat', 'WeChat', 'https://u.wechat.com/abc']]);
    expect(agencyChats({ wechat: ' wxid_abc ' })[0]).toMatchObject({ value: 'wxid_abc', url: null });
  });

  it('a group chat of another app still shows; nothing typed is no channel', () => {
    expect(brief({ groupChatLink: 'https://t.me/somegroup' })).toEqual([['group', 'Group chat', 'https://t.me/somegroup']]);
    expect(agencyChats({ groupChatLink: '  ', lineOa: null, whatsapp: '' })).toEqual([]);
    expect(agencyChats(null)).toEqual([]);
  });

  it('only http(s) is ever linked - the agency page\'s own rule', () => {
    for (const c of agencyChats({ groupChatLink: 'javascript:alert(1)', wechat: 'javascript:alert(1)', whatsapp: 'javascript:alert(1)' })) {
      expect(c.url === null || /^https:\/\//.test(c.url)).toBe(true);
    }
  });
});

describe('the Activity Plan shows them', () => {
  const PAGE = WEB('pages', 'PlansPage.tsx');

  it('a Chat column after Phone, on the table and the phone cards; the empty row spans it', () => {
    expect(PAGE).toMatch(/<TableCell>\{t\('pl\.phone'\)\}<\/TableCell>\s*\{\/\*[^]*?\*\/\}\s*<TableCell>Chat<\/TableCell>/);
    expect(PAGE).toContain('<AgencyChatLinks agency={p.agency} />');
    expect(PAGE).toContain('<AgencyChatLinks agency={p.agency} size={18} />');
    expect(PAGE).toContain('<TableSkeleton cols={isManager ? 16 : 15} />');
    expect(PAGE).toContain('<TableCell colSpan={isManager ? 16 : 15}>');
  });

  it('each channel with its logo: the Unified Inbox\'s LINE and WhatsApp, a WeChat one drawn here', () => {
    const links = WEB('components', 'agency', 'AgencyChatLinks.tsx');
    expect(links).toContain("import { ChannelIcon } from '../../pages/online-sale/inbox/ChannelAvatar'");
    expect(links).toContain('export function WeChatIcon');
    expect(links).toContain('target="_blank" rel="noopener noreferrer"');
    expect(links).toContain('navigator.clipboard.writeText(chat.value)');
  });
});

/** LINE message builders for the Events module. Plain data only (text + flex) so the existing LineService can push them. */
export type EvtMsg = { type: 'text'; text: string } | { type: 'flex'; altText: string; contents: object };

export const publicBase = () => (process.env.EVENTS_PUBLIC_URL ?? 'https://event.chaithanin.com').replace(/\/$/, '');
export const eventUrl = (slug: string, inv?: string) => `${publicBase()}/events/${slug}${inv ? `?inv=${inv}` : ''}`;
export const ticketsUrl = (registrationId: string, key: string) => `${publicBase()}/my-tickets?r=${registrationId}&k=${key}`;

const fmt = (d: Date | string, lang: 'th' | 'en') =>
  new Date(d).toLocaleString(lang === 'th' ? 'th-TH' : 'en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });

export type EvLite = { nameTh: string; nameEn: string; startsAt: Date; venue: string; slug: string; settings?: unknown };

/** Per-event override: settings.notificationTemplates[kind] = { th, en } with {name} {date} {venue} {url} placeholders. */
const custom = (ev: EvLite, kind: string, lang: 'th' | 'en', vars: Record<string, string>) => {
  const t = (ev.settings as any)?.notificationTemplates?.[kind]?.[lang] as string | undefined;
  return t ? t.replace(/\{(\w+)\}/g, (_m, k) => vars[k] ?? '') : null;
};

export function invitationMessage(ev: EvLite, invId: string, lang: 'th' | 'en' = 'th'): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const url = eventUrl(ev.slug, invId);
  const body = custom(ev, 'invitation', lang, { name, date: fmt(ev.startsAt, lang), venue: ev.venue, url })
    ?? (lang === 'th' ? `คุณได้รับเชิญเข้าร่วม ${name}\n${fmt(ev.startsAt, lang)}\n${ev.venue}` : `You are invited to ${name}\n${fmt(ev.startsAt, lang)}\n${ev.venue}`);
  const btn = (label: string, data: string, style: string) => ({ type: 'button', style, height: 'sm', action: { type: 'postback', label, data, displayText: label } });
  return [{
    type: 'flex', altText: name,
    contents: {
      type: 'bubble',
      body: { type: 'box', layout: 'vertical', spacing: 'md', contents: [
        { type: 'text', text: name, weight: 'bold', size: 'lg', wrap: true },
        { type: 'text', text: body, wrap: true, size: 'sm', color: '#555555' },
      ] },
      footer: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [
        { type: 'button', style: 'primary', height: 'sm', action: { type: 'uri', label: lang === 'th' ? 'ลงทะเบียน' : 'Register', uri: url } },
        btn(lang === 'th' ? 'จะไป' : "I'll attend", `action=cems_rsvp&inv=${invId}&r=yes`, 'secondary'),
        btn(lang === 'th' ? 'ไม่สะดวก' : "Can't make it", `action=cems_rsvp&inv=${invId}&r=no`, 'secondary'),
      ] },
    },
  }];
}

export function confirmationMessage(ev: EvLite, url: string, lang: 'th' | 'en' = 'th'): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const text = custom(ev, 'confirmation', lang, { name, date: fmt(ev.startsAt, lang), venue: ev.venue, url })
    ?? (lang === 'th' ? `ลงทะเบียนสำเร็จ ✅ ${name}\n${fmt(ev.startsAt, lang)}\n${ev.venue}\nตั๋ว QR ของคุณ: ${url}` : `You're registered ✅ ${name}\n${fmt(ev.startsAt, lang)}\n${ev.venue}\nYour QR tickets: ${url}`);
  return [{ type: 'text', text }];
}

export function reminderMessage(ev: EvLite, url: string, lang: 'th' | 'en' = 'th'): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const text = custom(ev, 'reminder', lang, { name, date: fmt(ev.startsAt, lang), venue: ev.venue, url })
    ?? (lang === 'th' ? `เตือนความจำ: ${name} ใกล้ถึงแล้ว\n${fmt(ev.startsAt, lang)} @ ${ev.venue}\nตั๋วของคุณ: ${url}` : `Reminder: ${name} is coming up\n${fmt(ev.startsAt, lang)} @ ${ev.venue}\nYour tickets: ${url}`);
  return [{ type: 'text', text }];
}

export function thankYouMessage(ev: EvLite, lang: 'th' | 'en' = 'th'): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const text = custom(ev, 'thankyou', lang, { name, date: '', venue: '', url: '' })
    ?? (lang === 'th' ? `ขอบคุณที่มาร่วมงาน ${name} 🙏` : `Thank you for joining ${name} 🙏`);
  return [{ type: 'text', text }];
}

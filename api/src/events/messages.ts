/** LINE message builders for the Events module. Plain data only (text + flex) so the existing LineService can push them. */
export type EvtMsg = { type: 'text'; text: string } | { type: 'flex'; altText: string; contents: object };

export const publicBase = () => (process.env.EVENTS_PUBLIC_URL ?? 'https://agency.chaithanin.com').replace(/\/$/, '');
export const eventUrl = (slug: string, inv?: string, lineLink?: string) => {
  const q = [inv ? `inv=${inv}` : '', lineLink ? `lt=${encodeURIComponent(lineLink)}` : ''].filter(Boolean).join('&');
  return `${publicBase()}/events/${slug}${q ? `?${q}` : ''}`;
};
export const ticketsUrl = (registrationId: string, key: string) => `${publicBase()}/my-tickets?r=${registrationId}&k=${key}`;

const fmt = (d: Date | string, lang: 'th' | 'en') =>
  new Date(d).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });

/**
 * Always English (owner's rule: the system's own words are English; the user confirmed on 2026-12-12 that the
 * Events LINE messages must be English). settings.notificationLang = 'th' is no longer honoured; an event can still
 * supply its own English wording via settings.notificationTemplates[kind].en / welcomeText.
 */
export const evLang = (_ev: { settings?: unknown }): 'th' | 'en' => 'en';

export type EvLite = { nameTh: string; nameEn: string; startsAt: Date; venue: string; slug: string; settings?: unknown };

/** Per-event override: settings.notificationTemplates[kind] = { th, en } with {name} {date} {venue} {url} placeholders. */
const custom = (ev: EvLite, kind: string, lang: 'th' | 'en', vars: Record<string, string>) => {
  const t = (ev.settings as any)?.notificationTemplates?.[kind]?.[lang] as string | undefined;
  return t ? t.replace(/\{(\w+)\}/g, (_m, k) => vars[k] ?? '') : null;
};

export function invitationMessage(ev: EvLite, invId: string, lang: 'th' | 'en' = evLang(ev)): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const url = eventUrl(ev.slug, invId);
  const body = custom(ev, 'invitation', lang, { name, date: fmt(ev.startsAt, lang), venue: ev.venue, url })
    ?? (`You are invited to ${name}\n${fmt(ev.startsAt, lang)}\n${ev.venue}`);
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
        { type: 'button', style: 'primary', height: 'sm', action: { type: 'uri', label: 'Register', uri: url } },
        btn("I'll attend", `action=cems_rsvp&inv=${invId}&r=yes`, 'secondary'),
        btn("Can't make it", `action=cems_rsvp&inv=${invId}&r=no`, 'secondary'),
      ] },
    },
  }];
}

export type QrCard = { name: string; qrUrl: string };
export const qrImageUrl = (registrationId: string, attendeeId: string, key: string) => `${publicBase()}/api/public/registrations/${registrationId}/qr/${attendeeId}?k=${key}`;

/** Text + one QR card per attendee (LINE flex: image hero), so the guest can show the QR straight from the chat. */
export function confirmationMessage(ev: EvLite, url: string, lang: 'th' | 'en' = evLang(ev), cards: QrCard[] = []): EvtMsg[] {
  const base = confirmationText(ev, url, lang);
  if (!cards.length) return base;
  const bubbles = cards.slice(0, 10).map((c) => ({
    type: 'bubble', size: 'kilo',
    hero: { type: 'image', url: c.qrUrl, size: 'full', aspectRatio: '1:1', aspectMode: 'fit', backgroundColor: '#FFFFFF', action: { type: 'uri', uri: url } },
    body: { type: 'box', layout: 'vertical', contents: [
      { type: 'text', text: c.name, weight: 'bold', wrap: true, align: 'center' },
      { type: 'text', text: 'Show this QR at the entrance', size: 'xs', color: '#888888', align: 'center', wrap: true },
    ] },
  }));
  return [...base, { type: 'flex', altText: 'Your QR ticket', contents: { type: 'carousel', contents: bubbles } }];
}

/** Sent after a successful check-in. Per-event override: settings.welcomeText. */
export function welcomeMessage(ev: EvLite, who?: string, lang: 'th' | 'en' = evLang(ev)): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const custom = (ev.settings as any)?.welcomeText as string | undefined;
  const text = custom ?? (`Welcome to ${name} 🎉`);
  return [{ type: 'text', text: who ? `${text}\n${who}` : text }];
}

function confirmationText(ev: EvLite, url: string, lang: 'th' | 'en'): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const text = custom(ev, 'confirmation', lang, { name, date: fmt(ev.startsAt, lang), venue: ev.venue, url })
    ?? (`You're registered ✅ ${name}\n${fmt(ev.startsAt, lang)}\n${ev.venue}\nYour QR tickets: ${url}`);
  return [{ type: 'text', text }];
}

export function reminderMessage(ev: EvLite, url: string, lang: 'th' | 'en' = evLang(ev)): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const text = custom(ev, 'reminder', lang, { name, date: fmt(ev.startsAt, lang), venue: ev.venue, url })
    ?? (`Reminder: ${name} is coming up\n${fmt(ev.startsAt, lang)} @ ${ev.venue}\nYour tickets: ${url}`);
  return [{ type: 'text', text }];
}

export function thankYouMessage(ev: EvLite, lang: 'th' | 'en' = evLang(ev)): EvtMsg[] {
  const name = lang === 'th' ? ev.nameTh : ev.nameEn;
  const text = custom(ev, 'thankyou', lang, { name, date: '', venue: '', url: '' })
    ?? (`Thank you for joining ${name} 🙏`);
  return [{ type: 'text', text }];
}

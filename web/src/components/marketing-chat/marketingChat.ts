import { useEffect, useState } from 'react';
import { api } from '../../api/client';

/**
 * The Marketing AI chat in the browser (owner, 2027-01-02). The server's shapes are in
 * api/src/marketing-chat/marketing-chat.rules.ts; these are their browser copies.
 */

export type ProviderId = 'gemini' | 'openai' | 'claude';
export interface ProviderChip { id: ProviderId; name: string; connected: boolean; note: string | null; model: string | null }
export interface ChatStatus {
  chat: boolean; providers: ProviderChip[]; defaultProvider: ProviderId | null; canPost: boolean;
  canva: { connected: boolean; note: string };
}

export interface SummaryRow { label: string; value: string }
export interface FigureRow { label: string; value: number | string | null; format: 'count' | 'money' | 'date' | 'text'; hint?: string }
export type ChatCard =
  | { kind: 'figures'; title: string; link: string; rows: FigureRow[] }
  | { kind: 'link'; title: string; url: string; external: boolean; hint: string | null }
  | { kind: 'ideas'; title: string; use: 'copyText' | 'title' | 'hashtags'; items: string[]; by: string };

/** The item window's fields the chat may fill (ContentItemDialog `Form`). */
export const FILL_KEYS = [
  'title', 'category', 'approach', 'channels', 'project', 'section', 'publishAt', 'copyDueOn', 'designDueOn',
  'ownerId', 'designerId', 'approverId', 'copyText', 'hashtags', 'visualGuide', 'canvaUrl',
] as const;
export type FillKey = (typeof FILL_KEYS)[number];
export type FillValues = Partial<Record<FillKey, string | string[]>>;

export type ChatAction =
  | { kind: 'create_item'; summary: SummaryRow[]; body: Record<string, unknown> }
  | { kind: 'create_plan'; summary: SummaryRow[]; body: Record<string, unknown> }
  | { kind: 'create_task'; summary: SummaryRow[]; body: Record<string, unknown>; repeats: number }
  | { kind: 'send_to_social'; summary: SummaryRow[]; itemId: string }
  | { kind: 'schedule_post'; summary: SummaryRow[]; body: { postId: string; accountIds: string[]; intendedAt: string | null } };

export interface ChatReply {
  text: string; cards: ChatCard[]; fill: { fields: FillValues; shown: SummaryRow[] } | null;
  action: ChatAction | null; problems: string[]; tool: string | null; refused: boolean; by: string;
}

/** The open item window, as the chat is told of it: its own fields only. id null: a new item. */
export interface ItemContext { id: string | null; status: string | null; form: FillValues }
export interface PageContext { path: string; item: ItemContext | null }

/** Fill the open item; returns how to put the fields back (Undo). */
export type FillHandler = (fields: FillValues) => () => void;

export interface ChatLine { id: string; role: 'user' | 'agent'; text: string; reply?: ChatReply; error?: boolean }

/**
 * The pages the chat button shows on: every page of the Marketing menu (Layout.tsx `marketingSection`)
 * and the Marketing Report in Reports. The server decides who may use it; the button asks it first.
 */
export const MARKETING_CHAT_PAGES: RegExp[] = [
  /^\/marketing(\/|$)/,
  /^\/social(\/|$)/,
  /^\/social-center(\/|$)/,
  /^\/settings\/integrations\/social(\/|$)/,
];
export function onMarketingPage(pathname: string, search = ''): boolean {
  if (MARKETING_CHAT_PAGES.some((re) => re.test(pathname))) return true;
  return pathname === '/reports' && new URLSearchParams(search).get('section') === 'marketing';
}

// ── the status, asked once per page load ─────────────────────────────────────────────────────────

let statusAsk: Promise<ChatStatus | null> | null = null;
/** Whether this person's chat is on and which AIs it offers. Null: not offered (not allowed, or switched off). */
export function loadChatStatus(): Promise<ChatStatus | null> {
  if (!statusAsk) {
    statusAsk = api.get<ChatStatus>('/marketing-chat/status').then((r) => (r.data?.chat ? r.data : null), () => null);
  }
  return statusAsk;
}
export function useChatStatus(enabled = true): ChatStatus | null {
  const [s, setS] = useState<ChatStatus | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void loadChatStatus().then((v) => { if (live) setS(v); });
    return () => { live = false; };
  }, [enabled]);
  return s;
}

const PROVIDER_KEY = 'marketingChat.provider';
export function savedProvider(status: ChatStatus | null): ProviderId | null {
  if (!status) return null;
  let saved: string | null = null;
  try { saved = localStorage.getItem(PROVIDER_KEY); } catch { /* private mode */ }
  const ok = status.providers.find((p) => p.id === saved && p.connected);
  return ok?.id ?? status.defaultProvider;
}
export function saveProvider(id: ProviderId) {
  try { localStorage.setItem(PROVIDER_KEY, id); } catch { /* private mode */ }
}

// ── Confirm: the endpoint is fixed here per kind, never taken from the reply ─────────────────────

export interface Done { text: string; link: string | null; external?: boolean }

const idOf = (d: unknown) => (d && typeof (d as { id?: unknown }).id === 'string' ? (d as { id: string }).id : null);

export async function confirmAction(a: ChatAction): Promise<Done> {
  switch (a.kind) {
    case 'create_item': {
      const r = await api.post('/marketing-content/items', a.body);
      const id = idOf(r.data);
      return { text: 'The item is in the planner.', link: id ? `/marketing/content?item=${encodeURIComponent(id)}` : '/marketing/content' };
    }
    case 'create_plan': {
      await api.post('/marketing-content/plans', a.body);
      return { text: 'The repeat plan is saved. Its items are made ahead of their days.', link: '/marketing/content?view=plans' };
    }
    case 'create_task': {
      const r = await api.post('/tasks', a.body);
      const id = idOf(r.data);
      return a.repeats > 1
        ? { text: `${a.repeats} tasks were made.`, link: null }
        : { text: 'The task is made.', link: id ? `/management/tasks/${encodeURIComponent(id)}` : null };
    }
    case 'send_to_social': {
      const r = await api.post<{ postId: string; state: string; problem: string | null }>('/marketing-chat/send-to-social', { itemId: a.itemId });
      const link = `/social-center/posts/${encodeURIComponent(r.data.postId)}`;
      if (r.data.state === 'pending') return { text: 'Sent to the Social Center. It goes out only after its approvers approve it.', link };
      return { text: r.data.problem ? `It is in the Social Center as a draft: ${r.data.problem}` : 'It is in the Social Center.', link };
    }
    case 'schedule_post': {
      await api.post('/social-center/batches', a.body);
      return { text: 'Scheduled in the Social Center.', link: '/social-center/workspace' };
    }
    default:
      return { text: 'Done.', link: null };
  }
}

export function figureText(r: FigureRow): string {
  if (r.value === null || r.value === undefined || r.value === '') return '-';
  if (typeof r.value === 'number') {
    if (r.format === 'money') return `${r.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${r.hint ? ` ${r.hint}` : ''}`;
    return r.value.toLocaleString('en-US');
  }
  return String(r.value);
}

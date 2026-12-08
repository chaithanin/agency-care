import { useSyncExternalStore } from 'react';
import { errMsg } from '../../../api/client';

/**
 * What is being written in each chat, and which chats have a message on its way. It lives outside the
 * page: somebody can press Send, look at another chat and come back before the answer is there, and
 * must then find neither the same words ready to be sent again nor an empty box after a failure.
 *
 * Kept for the browser tab only, and for the person signed in: the next one on this computer starts empty.
 */
export type Mode = 'reply' | 'note';
const words = new Map<string, string>();
const onTheWay = new Set<string>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export const draftKey = (userId: string, chatId: string, mode: Mode) => `inbox-draft:${userId}:${chatId}:${mode}`;

export function readDraft(key: string): string {
  const known = words.get(key);
  if (known !== undefined) return known;
  let kept = '';
  try { kept = sessionStorage.getItem(key) ?? ''; } catch { /* private window */ }
  words.set(key, kept);
  return kept;
}

export function writeDraft(key: string, text: string): void {
  words.set(key, text);
  try { if (text) sessionStorage.setItem(key, text); else sessionStorage.removeItem(key); } catch { /* private window */ }
  tell();
}

/** Words that could not be sent go back to their box, before anything written there since. */
export function giveBack(key: string, text: string): void {
  if (!text) return;
  const since = readDraft(key);
  writeDraft(key, since.trim() ? `${text}\n${since}` : text);
}

/** False when this chat already has a message on its way: the second press does nothing. */
export function startSending(chatId: string): boolean {
  if (onTheWay.has(chatId)) return false;
  onTheWay.add(chatId);
  tell();
  return true;
}
export function doneSending(chatId: string): void { onTheWay.delete(chatId); tell(); }

export const isSending = (chatId: string) => onTheWay.has(chatId);

export const useDraft = (key: string) => useSyncExternalStore(subscribe, () => readDraft(key));
export const useSending = (chatId: string) => useSyncExternalStore(subscribe, () => isSending(chatId));

/** No answer at all: the message may have gone out, so nobody is told simply to send it again. */
export function whyNotSent(e: unknown): { lost: boolean; why: string } {
  const lost = !(e as { response?: unknown } | null)?.response;
  return { lost, why: lost ? 'The connection was lost. Check in the chat whether it went out before you send it again.' : errMsg(e) };
}

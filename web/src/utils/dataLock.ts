/**
 * The data lock's moving parts, without any screen (components/DataGuard.tsx draws the viewer and
 * says no). Owner, 2027-01-01: only Admin and Super admin accounts may export, print, download or copy
 * data out; everyone else keeps typing and pasting into the boxes they fill in.
 */

/** A box the person types in (not read-only): copy, cut, select and the context menu stay there. */
export function isTypingBox(el: EventTarget | null): boolean {
  const start = el instanceof Element ? el : el instanceof Node ? el.parentElement : null;
  const box = start?.closest('input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]');
  if (!box) return false;
  if (box instanceof HTMLInputElement) {
    if (box.readOnly || box.disabled) return false;
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image', 'range', 'color', 'hidden'].includes(box.type);
  }
  if (box instanceof HTMLTextAreaElement) return !box.readOnly && !box.disabled;
  return true;
}

export const FILE_URL = /^(blob|data):/i;

/** What the lock replaced, kept for the one approved way out (posting by hand, below). */
let original: { writeText?: (text: string) => Promise<void>; click?: () => void } = {};
const APPROVED = 'data-approved-save';

/**
 * The Social Center's guided task: Marketing staff copy a caption and save a post's picture to post
 * by hand (owner, 2027-01-01). Only that drawer calls these, and only for someone it lets (mayPostByHand).
 */
export async function approvedCopy(text: string): Promise<void> {
  const write = original.writeText ?? ((t: string) => navigator.clipboard.writeText(t));
  await write.call(navigator.clipboard, text);
}
export function approvedSave(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.setAttribute(APPROVED, '');
  document.body.appendChild(a);
  (original.click ?? HTMLAnchorElement.prototype.click).call(a);
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ── the lock itself ───────────────────────────────────────────────────────────────────────────────
const LOCK_CSS = `
html.data-locked body { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
html.data-locked input:not([readonly]):not([disabled]), html.data-locked textarea:not([readonly]):not([disabled]),
html.data-locked [contenteditable=""], html.data-locked [contenteditable="true"], html.data-locked [contenteditable="plaintext-only"] {
  -webkit-user-select: text; user-select: text; -webkit-touch-callout: default;
}
html.data-locked img, html.data-locked a { -webkit-user-drag: none; }
@media print {
  html.data-locked body { display: none !important; }
  html.data-locked::after { content: "Printing is for Admin accounts only"; display: block; padding: 24px; font: 16px sans-serif; }
}`;

/**
 * Puts the lock on; gives back what takes it off. `say` tells the person no (the caller keeps it from
 * repeating); `view` shows a file the page made (a blob: or data: address) on screen instead.
 */
export function lockData({ say, view, refusal }: { say: () => void; view: (address: string) => void; refusal: string }): () => void {
  const undo: (() => void)[] = [];
  const on = <K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void) => {
    document.addEventListener(type, fn as EventListener, true);
    undo.push(() => document.removeEventListener(type, fn as EventListener, true));
  };
  const swap = <T extends object, K extends keyof T>(obj: T, key: K, value: T[K]) => {
    const had = Object.prototype.hasOwnProperty.call(obj, key);
    const before = obj[key];
    try { Object.defineProperty(obj, key, { value, configurable: true, writable: true }); } catch { return; }
    undo.push(() => {
      if (had) Object.defineProperty(obj, key, { value: before, configurable: true, writable: true });
      else delete (obj as Record<PropertyKey, unknown>)[key as PropertyKey];
    });
  };

  document.documentElement.classList.add('data-locked');
  undo.push(() => document.documentElement.classList.remove('data-locked'));
  const style = document.createElement('style');
  style.setAttribute('data-lock', '');
  style.textContent = LOCK_CSS;
  document.head.appendChild(style);
  undo.push(() => style.remove());

  // copying out of the page; a box the person types in keeps its own copy, cut and paste
  const outside = (e: Event) => {
    if (isTypingBox(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    say();
  };
  on('copy', outside);
  on('cut', outside);
  on('contextmenu', (e) => { if (!isTypingBox(e.target)) e.preventDefault(); });
  // dragging a picture or a link out saves it; the app's own drag-and-drop marks itself draggable="true"
  on('dragstart', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || isTypingBox(t) || t.closest('[draggable="true"]')) return;
    e.preventDefault();
  });
  // Ctrl/Cmd + P (print) and + S (save the page)
  on('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'p' || k === 's') { e.preventDefault(); e.stopPropagation(); say(); }
  });
  // a link in the page that saves a file, or opens one the page made
  on('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a') : null;
    if (!a || a.hasAttribute(APPROVED)) return;
    if (a.hasAttribute('download')) { e.preventDefault(); e.stopPropagation(); say(); return; }
    if (FILE_URL.test(a.href)) { e.preventDefault(); e.stopPropagation(); view(a.href); }
  });

  // the same from code: an export saves through a link it never puts in the page
  const anchorClick = HTMLAnchorElement.prototype.click;
  const anchorDispatch = HTMLAnchorElement.prototype.dispatchEvent;
  original.click = anchorClick;
  undo.push(() => { original = {}; });
  const refuseOrView = (a: HTMLAnchorElement): boolean => {
    if (a.hasAttribute('download')) { say(); return true; }
    if (FILE_URL.test(a.href)) { view(a.href); return true; }
    return false;
  };
  swap(HTMLAnchorElement.prototype, 'click', function click(this: HTMLAnchorElement) {
    if (!refuseOrView(this)) anchorClick.call(this);
  });
  swap(HTMLAnchorElement.prototype, 'dispatchEvent', function dispatchEvent(this: HTMLAnchorElement, ev: Event) {
    if (ev.type === 'click' && refuseOrView(this)) return false;
    return anchorDispatch.call(this, ev);
  });
  // a print window (every export and print opens an empty one and writes into it), or a file in a new tab
  const realOpen = window.open.bind(window);
  swap(window, 'open', ((url?: string | URL, target?: string, features?: string) => {
    const u = url == null ? '' : String(url);
    if (u === '' || u === 'about:blank') { say(); return null; }
    if (FILE_URL.test(u)) { view(u); return null; }
    return realOpen(url, target, features);
  }) as typeof window.open);
  swap(window, 'print', () => { say(); });
  const w = window as unknown as Record<string, unknown>;
  if (typeof w.showSaveFilePicker === 'function') {
    swap(w, 'showSaveFilePicker', () => { say(); return Promise.reject(new DOMException(refusal, 'AbortError')); });
  }
  // the clipboard, written from code (the Copy buttons)
  const clip = navigator.clipboard as (Clipboard & Record<string, unknown>) | undefined;
  if (clip) {
    original.writeText = clip.writeText;
    const refuse = () => { say(); return Promise.reject(new DOMException(refusal, 'NotAllowedError')); };
    swap(clip, 'writeText', refuse as Clipboard['writeText']);
    swap(clip, 'write', refuse as Clipboard['write']);
  }
  const exec = document.execCommand.bind(document);
  swap(document, 'execCommand', ((cmd: string, ui?: boolean, value?: string) => {
    if (/^(copy|cut)$/i.test(cmd)) { say(); return false; }
    return exec(cmd, ui, value);
  }) as Document['execCommand']);

  return () => { while (undo.length) undo.pop()!(); };
}

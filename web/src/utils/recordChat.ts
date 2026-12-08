/** The chat on a record: the parts of it that only work on text. Tested in api/test/web/record-chat-web.spec.ts. */

/** The word being typed after an @, up to the caret, or null when nobody is being tagged. */
export function mentionQuery(text: string, caret: number): { start: number; q: string } | null {
  const upTo = text.slice(0, caret);
  const m = /(^|\s)@([^\s@]{0,30})$/.exec(upTo);
  return m ? { start: upTo.length - m[2].length - 1, q: m[2] } : null;
}

/**
 * The names offered while somebody is being tagged: the people on the record first, then the staff. Names
 * with a word that starts with what was typed come before names that only contain it, because Enter takes
 * the first one: "@An" is Ann, not Pim Manager. Nobody is offered himself; he would not be rung.
 */
export function tagChoices<P extends { id: string; name: string | null }>(
  q: string, onRecord: P[], staff: P[], leaveOut: string[],
): P[] {
  const typed = q.toLowerCase();
  const all = [...onRecord, ...staff.filter((s) => !onRecord.some((p) => p.id === s.id))]
    .filter((p) => p.name && !leaveOut.includes(p.id) && p.name.toLowerCase().includes(typed));
  const starts = (p: P) => (p.name ?? '').toLowerCase().split(/\s+/).some((w) => w.startsWith(typed));
  return [...all.filter(starts), ...all.filter((p) => !starts(p))].slice(0, 30);
}

/**
 * The people still tagged in the text: a name deleted from it is not rung. `picked` is user id to name.
 * Longest name first, each taken out of the text as it is found: "@Anna" is not also "@Ann". A space after
 * the name is not asked for, because Thai is written without one.
 */
export function mentionsIn(body: string, picked: ReadonlyMap<string, string>): string[] {
  let left = body;
  const found = new Set<string>();
  for (const [id, name] of [...picked].sort((a, b) => b[1].length - a[1].length)) {
    if (!name || !left.includes(`@${name}`)) continue;
    found.add(id);
    // two people with the same name are both meant only if both were picked and both are written
    left = left.replace(`@${name}`, () => ' ');
  }
  return [...picked.keys()].filter((id) => found.has(id));
}

/** The text cut into plain parts and tags, so the tags can be shown in bold. The longest name wins. */
export function splitMentions(body: string, tagged: string[]): { text: string; tag: boolean }[] {
  const list = tagged.filter(Boolean).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!list.length) return [{ text: body, tag: false }];
  return body.split(new RegExp(`(@(?:${list.join('|')}))`, 'g')).map((text, i) => ({ text, tag: i % 2 === 1 })).filter((p) => p.text);
}

/** Is this "somebody wrote" signal about the chat on screen? Every chat of the company sends one. */
export function isThisChat(meta: unknown, root?: { type: string; id: string } | null): boolean {
  const m = (meta ?? {}) as { rootType?: string; rootId?: string };
  return !!root && m.rootType === root.type && m.rootId === root.id;
}

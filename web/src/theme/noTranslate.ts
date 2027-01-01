/**
 * Buttons and labels stay out of page translation (owner, 31 Dec 2026: "Protect buttons only").
 *
 * Why: the screen is English, but `web/index.html` says `<html lang="th">`, and a phone can translate
 * the page: Chrome's own translator, or the language picker (Google's translator, GoogleTranslate.tsx).
 * A translator wraps each piece of text in its own `<font>` tags. When React then changes a button's
 * label, it cannot find the text it put there; translatePatch.ts keeps the page from crashing by
 * leaving that text alone, so the old words stay beside the new ones. The Content Planner's
 * "Make itemSave" was one of these.
 *
 * So the controls whose words change while the page is open are marked "do not translate", once,
 * here, for every page: buttons, icon buttons, round buttons, toggles, tabs, chips, menu and
 * drop-down choices, the choice shown in a drop-down, and a dialog's footer. Everything else on the
 * page — headings, body text, tables, records, Thai content — is translated as before, and
 * `<html lang>` is not changed.
 *
 * Two marks, because translators read different ones:
 * - `translate="no"`, the web's own mark, read by Chrome's translator. It reaches every one of these.
 * - the `notranslate` class, which Google's translator has always read. MUI 6 does not join a default
 *   className with a component's own, so it reaches only the controls that set no class of their own.
 */
export const NO_TRANSLATE = { translate: 'no', className: 'notranslate' } as const;

/** The MUI components whose default props carry NO_TRANSLATE. */
export const KEPT_OUT_OF_TRANSLATION = [
  'MuiButton',
  'MuiIconButton',
  'MuiFab',
  'MuiToggleButton',
  'MuiTab',
  'MuiChip',
  'MuiMenuItem',
  'MuiDialogActions',
] as const;

type Overrides = { defaultProps?: Record<string, unknown> } & Record<string, unknown>;

/**
 * The theme's components with NO_TRANSLATE added to each one's default props. A default the theme
 * already gives (Button's `disableElevation`) is kept, and a page can still turn translation back on
 * for one control by giving it `translate="yes"`. A drop-down gets the mark on the choice it shows
 * (`SelectDisplayProps`), not on the field.
 */
export function keepOutOfTranslation<C extends object>(components: C): C {
  const out = { ...components } as Record<string, Overrides | undefined>;
  for (const name of KEPT_OUT_OF_TRANSLATION) {
    const cur = out[name] ?? {};
    out[name] = { ...cur, defaultProps: { ...NO_TRANSLATE, ...(cur.defaultProps ?? {}) } };
  }
  const select = out.MuiSelect ?? {};
  const shown = (select.defaultProps?.SelectDisplayProps ?? {}) as Record<string, unknown>;
  out.MuiSelect = {
    ...select,
    defaultProps: { ...(select.defaultProps ?? {}), SelectDisplayProps: { ...NO_TRANSLATE, ...shown } },
  };
  return out as C;
}

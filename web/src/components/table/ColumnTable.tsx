import {
  Children, Fragment, cloneElement, createContext, forwardRef, isValidElement, useContext, useEffect, useLayoutEffect,
  useMemo, useRef, useState, useSyncExternalStore,
  type DragEvent, type HTMLAttributes, type ReactElement, type ReactNode, type TableHTMLAttributes,
} from 'react';
import {
  Box, Button, Checkbox, Divider, GlobalStyles, IconButton, List, ListItem, ListItemButton, ListItemText, Popover,
  TableCell, Tooltip, Typography, useMediaQuery, type Theme,
} from '@mui/material';
import { useForkRef } from '@mui/material/utils';
import ViewColumnRoundedIcon from '@mui/icons-material/ViewColumnRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import { useLocation } from 'react-router-dom';
import { columnIds, createColumnStore, moveColumn, orderColumns, pageKey, planRow, type ColumnStore } from '../../utils/columnLayout';

/**
 * Drag a heading to move its column, and hide or show columns, on every table in the app.
 *
 * Owner, 2026-12-21: "ให้สามารถ drag and drop และสามารถซ่อนหรือแสดงได้ ทุกหน้าที่มี". There are over 330
 * tables on 200 pages, so no page is changed. The theme (`theme/ThemeContext.tsx`) makes MUI's
 * Table, TableHead and TableRow draw themselves with the three parts below, and `Layout` turns them
 * on for the staff app. A page added later has it from the start.
 *
 * What a page needs to know: nothing. A row's cells are put in order as they are drawn, by their
 * place in the row, so a row has one cell for each heading, as it must anyway. The decisions (which
 * order, which table is which, a total over three columns) are in `utils/columnLayout.ts`.
 *
 * A table nobody has changed is drawn exactly as its page wrote it.
 */

// ── What a heading row says about itself ─────────────────────────────────────

interface HeadCell { span: number; text: string; key: string; pin: 'left' | 'right' | null; tick: boolean }
interface Column { id: string; name: string; tick: boolean }
interface Columns { list: Column[]; left: number; right: number }
interface RowLayout { order: number[]; total: number }

type AnyProps = Record<string, unknown> & { children?: ReactNode };

/** The cells of a row, with `<>…</>` opened, `false` left out, and a key that does not move. */
function cellsOf(children: ReactNode): ReactElement<AnyProps>[] {
  const out: ReactElement<AnyProps>[] = [];
  for (const c of Children.toArray(children)) {
    if (!isValidElement<AnyProps>(c)) continue;
    if (c.type === Fragment) {
      for (const x of cellsOf(c.props.children)) out.push(cloneElement(x, { key: `${c.key}/${x.key}` }));
    } else out.push(c);
  }
  return out;
}

/** The words of a heading, read from what the page wrote (not the screen, which may be translated). */
function wordsOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(wordsOf).join('');
  if (!isValidElement<AnyProps>(node)) return '';
  const own = wordsOf(node.props.children);
  if (own.trim()) return own;
  // <SortHead label="Status" />, <RowNoHead />
  const label = node.props.label ?? (node.type as { columnLabel?: string }).columnLabel ?? node.props['aria-label'];
  return typeof label === 'string' ? label : '';
}

const spanOf = (cell: ReactElement<AnyProps>) => Math.max(1, Number(cell.props.colSpan) || 1);

function pinOf(cell: ReactElement<AnyProps>): HeadCell['pin'] {
  const sx = cell.props.sx as Record<string, unknown> | undefined;
  if (!sx || typeof sx !== 'object' || sx.position !== 'sticky') return null;
  return sx.left !== undefined ? 'left' : sx.right !== undefined ? 'right' : null;
}

/** The columns of a table from its heading rows. A name comes from the first row that has one. */
function columnsOf(rows: HeadCell[][]): Columns {
  const total = Math.max(0, ...rows.map((r) => r.reduce((n, c) => n + c.span, 0)));
  const at: { text: string; key: string; tick: boolean }[] = Array.from({ length: total }, (_, i) => ({ text: '', key: `c${i}`, tick: false }));
  let left = 0; let right = 0;
  for (const row of rows) {
    let i = 0;
    for (const c of row) {
      if (c.span === 1 && at[i]) {
        if (!at[i].text.trim()) at[i] = { text: c.text, key: c.key, tick: at[i].tick || c.tick };
        if (c.pin === 'left') left = Math.max(left, i + 1);
        if (c.pin === 'right') right = Math.max(right, total - i);
      }
      i += c.span;
    }
  }
  const ids = columnIds(at);
  return {
    list: at.map((c, i) => ({ id: ids[i], tick: c.tick && !c.text.trim(), name: c.text.replace(/\s+/g, ' ').trim() || (c.tick ? 'Tick box' : `Column ${i + 1}`) })),
    left, right,
  };
}

// ── Shared between the app, a table and its rows ─────────────────────────────

/** One table on the page, as the Columns menu sees it. */
interface TableHandle {
  element(): HTMLTableElement | null;
  columns(): Columns | null;
  /** Every column in the chosen order, and the ones hidden. */
  chosen(): { order: string[]; hidden: Set<string> };
  save(order: string[], hidden: Set<string>): void;
  reset(): void;
  report(row: HTMLTableRowElement, cells: HeadCell[] | null): void;
  /** The column under a heading cell, or null when it covers several or is pinned. */
  columnAt(cell: HTMLTableCellElement): string | null;
  openMenu(anchor: HTMLElement): void;
}

interface Host { store: ColumnStore; page: string; phone: boolean; tables: Set<TableHandle>; openMenu(anchor: HTMLElement, tables: TableHandle[]): void }

const HostContext = createContext<Host | null>(null);
const HandleContext = createContext<TableHandle | null>(null);
const LayoutContext = createContext<RowLayout | null>(null);
const HeadContext = createContext(false);

// ── The three parts MUI draws with ───────────────────────────────────────────

type Owned<T> = T & { ownerState?: unknown };

/** MUI adds a role when it is given a component of ours; on a real <table> the browser has it. */
const nativeRole = (role: string | undefined) => (role === 'table' || role === 'rowgroup' || role === 'row' ? undefined : role);

export const ColumnTable = forwardRef<HTMLTableElement, Owned<TableHTMLAttributes<HTMLTableElement>>>(
  function ColumnTable({ ownerState: _o, role, ...rest }, ref) {
    const host = useContext(HostContext);
    if (!host) return <table ref={ref} role={nativeRole(role)} {...rest} />;
    return <LiveTable ref={ref} host={host} role={nativeRole(role)} {...rest} />;
  },
);

const LiveTable = forwardRef<HTMLTableElement, TableHTMLAttributes<HTMLTableElement> & { host: Host }>(
  function LiveTable({ host, children, ...rest }, ref) {
    const el = useRef<HTMLTableElement | null>(null);
    const setRef = useForkRef(ref, el);
    const [columns, setColumns] = useState<Columns | null>(null);
    const version = useSyncExternalStore(host.store.subscribe, host.store.version);

    const chosen = useMemo(() => {
      const ids = columns?.list.map((c) => c.id) ?? [];
      const entry = ids.length ? host.store.get(host.page, ids) : null;
      const order = columns ? orderColumns(ids, entry?.cols ?? [], columns.left, columns.right) : [];
      const hidden = new Set(ids.filter((id) => entry?.hidden.includes(id)));
      if (hidden.size === ids.length) hidden.clear();
      return { ids, order, hidden };
      // `version` is what changes when a choice is saved
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [columns, host.store, host.page, version]);

    // On a phone some tables become cards, one per row, and place their cells by number
    // (`utils/phoneCards.ts`). There is no heading to drag there, so those keep the page's order.
    const [cards, setCards] = useState(false);
    useLayoutEffect(() => {
      setCards(host.phone && !!el.current && getComputedStyle(el.current).display !== 'table');
    }, [host.phone]);

    const changed = !cards && (chosen.hidden.size > 0 || chosen.order.some((id, i) => id !== chosen.ids[i]));
    const wanted = changed ? chosen.order.filter((id) => !chosen.hidden.has(id)).map((id) => chosen.ids.indexOf(id)).join() : '';
    const total = chosen.ids.length;
    const layout = useMemo<RowLayout | null>(() => (wanted ? { order: wanted.split(',').map(Number), total } : null), [wanted, total]);

    const now = useRef({ host, columns, chosen, layout });
    now.current = { host, columns, chosen, layout };

    const handle = useMemo<TableHandle>(() => {
      const rows = new Map<HTMLTableRowElement, HeadCell[]>();
      let signature = '';
      return {
        element: () => el.current,
        columns: () => now.current.columns,
        chosen: () => now.current.chosen,
        save: (order, hidden) => {
          const { host: h, chosen: c } = now.current;
          const natural = !hidden.size && order.every((id, i) => id === c.ids[i]);
          if (natural) h.store.reset(h.page, c.ids); else h.store.save(h.page, c.ids, order, [...hidden]);
        },
        reset: () => now.current.host.store.reset(now.current.host.page, now.current.chosen.ids),
        report: (row, cells) => {
          if (cells) rows.set(row, cells); else rows.delete(row);
          const inOrder = [...rows].filter(([r]) => r.isConnected).sort(([a], [b]) => a.rowIndex - b.rowIndex).map(([, c]) => c);
          const next = JSON.stringify(inOrder);
          if (next === signature) return;
          signature = next;
          const found = columnsOf(inOrder);
          setColumns(found.list.length > 1 ? found : null);
        },
        columnAt: (cell) => {
          const { columns: cols, layout: l, chosen: c } = now.current;
          if (!cols || cell.colSpan !== 1) return null;
          let at = 0;
          for (let p = cell.previousElementSibling; p; p = p.previousElementSibling) at += (p as HTMLTableCellElement).colSpan ?? 1;
          const i = l ? l.order[at] : at;
          if (i === undefined || i >= cols.list.length || i < cols.left || i >= cols.list.length - cols.right) return null;
          return c.ids[i];
        },
        openMenu: (anchor) => now.current.host.openMenu(anchor, [handle]),
      };
    }, []);

    // A heading row is drawn before its table knows the columns, so look again once it does.
    useLayoutEffect(() => {
      for (const row of Array.from(el.current?.tHead?.rows ?? [])) letMove(row, handle);
    }, [columns, layout, handle]);

    useEffect(() => {
      host.tables.add(handle);
      return () => { host.tables.delete(handle); };
    }, [host.tables, handle]);

    return (
      <HandleContext.Provider value={handle}>
        <LayoutContext.Provider value={layout}>
          <HeadContext.Provider value={false}>
            <table ref={setRef} {...rest}>
              {columns && !cards && (
                // A caption is the one place a button can go without adding a column, a row, or a
                // margin to whatever the page put the table in. With a mouse it takes no height.
                <caption className="ac-columns" data-html2canvas-ignore="true">
                  <div>
                    <IconButton size="small" aria-label="Columns: move, hide or show" title="Columns: move, hide or show" aria-haspopup="dialog"
                      onClick={(e) => { e.stopPropagation(); handle.openMenu(e.currentTarget); }}>
                      <ViewColumnRoundedIcon fontSize="small" />
                    </IconButton>
                  </div>
                </caption>
              )}
              {children}
            </table>
          </HeadContext.Provider>
        </LayoutContext.Provider>
      </HandleContext.Provider>
    );
  },
);

export const ColumnTableHead = forwardRef<HTMLTableSectionElement, Owned<HTMLAttributes<HTMLTableSectionElement>>>(
  function ColumnTableHead({ ownerState: _o, role, ...rest }, ref) {
    return <HeadContext.Provider value><thead ref={ref} role={nativeRole(role)} {...rest} /></HeadContext.Provider>;
  },
);

export const ColumnTableRow = forwardRef<HTMLTableRowElement, Owned<HTMLAttributes<HTMLTableRowElement>>>(
  function ColumnTableRow({ ownerState: _o, role, children, ...rest }, ref) {
    const layout = useContext(LayoutContext);
    const handle = useContext(HandleContext);
    const head = useContext(HeadContext);
    const row = { ...rest, role: nativeRole(role) };
    if (head && handle) return <HeadRow ref={ref} handle={handle} layout={layout} {...row}>{children}</HeadRow>;
    return <tr ref={ref} {...row}>{layout ? arrange(cellsOf(children), layout) : children}</tr>;
  },
);

function arrange(cells: ReactElement<AnyProps>[], layout: RowLayout, head = false): ReactNode[] {
  const spans = cells.map(spanOf);
  return planRow(spans, layout.order, layout.total, head).map((s, i) => {
    if (s.cell === null) return <TableCell key={`empty-${i}`} colSpan={s.span} />;
    const c = cells[s.cell];
    if (!head && s.span === spans[s.cell]) return c;
    return cloneElement(c, { ...(s.span === spans[s.cell] ? {} : { colSpan: s.span }), ...(head ? { key: `${c.key}@${spans[s.cell] > 1 ? i : ''}` } : {}) });
  });
}

// ── Dragging a heading ───────────────────────────────────────────────────────

let dragged: { handle: TableHandle; id: string } | null = null;

const cellUnder = (e: DragEvent<HTMLTableRowElement>): HTMLTableCellElement | null => {
  const cell = (e.target as Element).closest?.('th,td') as HTMLTableCellElement | null;
  return cell && cell.parentElement === e.currentTarget ? cell : null;
};
/** Set on the element, not in JSX: a heading may be drawn by a component of the page's own. */
const letMove = (row: HTMLTableRowElement, handle: TableHandle) => {
  for (const c of Array.from(row.cells)) c.draggable = !!handle.columnAt(c);
};
const clearMark = (row: HTMLTableRowElement) => {
  for (const c of Array.from(row.cells)) c.removeAttribute('data-drop');
};

const HeadRow = forwardRef<HTMLTableRowElement, HTMLAttributes<HTMLTableRowElement> & { handle: TableHandle; layout: RowLayout | null }>(
  function HeadRow({ handle, layout, children, ...rest }, ref) {
    const el = useRef<HTMLTableRowElement | null>(null);
    const setRef = useForkRef(ref, el);
    const cells = cellsOf(children);
    const said = cells.map<HeadCell>((c) => {
      const text = wordsOf(c);
      return { span: spanOf(c), text, key: String(c.key), pin: pinOf(c), tick: !text.trim() && c.props.padding === 'checkbox' };
    });

    // After every draw: tell the table its headings (it does nothing when they are the same), and
    // let the ones that may move be picked up.
    useLayoutEffect(() => {
      const row = el.current!;
      handle.report(row, said);
      letMove(row, handle);
    });
    useLayoutEffect(() => {
      const row = el.current!;
      return () => handle.report(row, null);
    }, [handle]);

    // On entering as well as over: a quick drop comes before the first "over" of the last heading.
    const over = (e: DragEvent<HTMLTableRowElement>) => {
      if (dragged?.handle !== handle) return;
      const cell = cellUnder(e);
      clearMark(e.currentTarget);
      const id = cell && handle.columnAt(cell);
      if (!cell || !id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (id === dragged.id) return;
      const box = cell.getBoundingClientRect();
      cell.setAttribute('data-drop', e.clientX < box.left + box.width / 2 ? 'before' : 'after');
    };

    return (
      <tr ref={setRef} {...rest}
        onDragStart={(e) => {
          const cell = e.target as HTMLTableCellElement;
          const id = cell.parentElement === e.currentTarget ? handle.columnAt(cell) : null;
          if (!id) return;
          dragged = { handle, id };
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', cell.textContent ?? '');
          cell.setAttribute('data-dragged', '');
        }}
        onDragEnter={over}
        onDragOver={over}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clearMark(e.currentTarget); }}
        onDrop={(e) => {
          if (dragged?.handle !== handle) return;
          e.preventDefault();
          const cell = cellUnder(e);
          const side = cell?.getAttribute('data-drop');
          const target = cell && handle.columnAt(cell);
          const { id } = dragged;
          dragged = null; // the heading may be drawn anew by the move, and then its "dragend" is lost
          clearMark(e.currentTarget);
          if (!target || (side !== 'before' && side !== 'after')) return;
          const { order, hidden } = handle.chosen();
          handle.save(moveColumn(order, id, target, side), hidden);
        }}
        onDragEnd={(e) => {
          dragged = null;
          clearMark(e.currentTarget);
          (e.target as Element).removeAttribute?.('data-dragged');
        }}
      >
        {layout ? arrange(cells, layout, true) : children}
      </tr>
    );
  },
);

// ── The Columns menu ─────────────────────────────────────────────────────────

/** Every column of one table: tick to show, arrows to move (for touch and the keyboard). */
function ColumnsList({ table }: { table: TableHandle }) {
  const cols = table.columns();
  if (!cols) return null;
  const { order, hidden } = table.chosen();
  const byId = new Map(cols.list.map((c) => [c.id, c]));
  const shown = order.filter((id) => !hidden.has(id) && !byId.get(id)?.tick);
  const first = cols.left; const last = order.length - cols.right - 1;
  const toggle = (id: string) => {
    const next = new Set(hidden);
    if (!next.delete(id)) next.add(id);
    table.save(order, next);
  };
  return (
    <List dense disablePadding sx={{ maxHeight: 'min(60vh, 520px)', overflowY: 'auto', py: 0.5 }}>
      {order.map((id, i) => {
        const c = byId.get(id)!;
        const on = !hidden.has(id);
        // a tick box works on the rows and has to stay in sight; so does the last column left
        const fixed = c.tick || (on && shown.length === 1);
        const move = (to: number, side: 'before' | 'after') => table.save(moveColumn(order, id, order[to], side), hidden);
        return (
          <ListItem key={id} disablePadding secondaryAction={(
            <Box sx={{ display: 'flex' }}>
              <IconButton size="small" aria-label={`Move ${c.name} earlier`} disabled={i <= first || i > last} onClick={() => move(i - 1, 'before')}><ArrowUpwardRoundedIcon sx={{ fontSize: 16 }} /></IconButton>
              <IconButton size="small" aria-label={`Move ${c.name} later`} disabled={i >= last || i < first} onClick={() => move(i + 1, 'after')}><ArrowDownwardRoundedIcon sx={{ fontSize: 16 }} /></IconButton>
            </Box>
          )}>
            <ListItemButton dense disabled={fixed} onClick={() => toggle(id)} sx={{ py: 0.25, pr: 9 }}>
              <Checkbox edge="start" size="small" checked={on} disabled={fixed} tabIndex={-1} inputProps={{ 'aria-label': `Show ${c.name}` }} />
              <ListItemText primary={c.name} primaryTypographyProps={{ variant: 'body2', noWrap: true }} />
            </ListItemButton>
          </ListItem>
        );
      })}
    </List>
  );
}

function ColumnsPopover({ anchor, tables, onClose }: { anchor: HTMLElement | null; tables: TableHandle[]; onClose: () => void }) {
  const [picked, setPicked] = useState<TableHandle | null>(null);
  useEffect(() => { setPicked(tables.length === 1 ? tables[0] : null); }, [tables]);
  const live = picked?.columns() ? picked : null;
  return (
    <Popover open={!!anchor} anchorEl={anchor} onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { sx: { width: 320, maxWidth: 'calc(100vw - 32px)', borderRadius: '16px' }, 'aria-label': 'Columns', role: 'dialog' } }}>
      <Box sx={{ px: 2, pt: 1.25, pb: 0.75, display: 'flex', alignItems: 'center', gap: 1 }}>
        {live && tables.length > 1 && (
          <IconButton size="small" edge="start" aria-label="Back to the tables on this page" onClick={() => setPicked(null)}><ArrowBackRoundedIcon fontSize="small" /></IconButton>
        )}
        <Typography fontWeight={700} sx={{ flex: 1 }}>{live || !tables.length ? 'Columns' : 'Which table?'}</Typography>
        {live && <Button size="small" onClick={() => live.reset()}>Reset</Button>}
      </Box>
      {live && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, pb: 1 }}>
          On a computer you can also drag a heading in the table.
        </Typography>
      )}
      <Divider />
      {live ? <ColumnsList table={live} /> : tables.length ? (
        <List dense disablePadding sx={{ maxHeight: '60vh', overflowY: 'auto', py: 0.5 }}>
          {tables.map((t, i) => {
            const names = (t.columns()?.list ?? []).filter((c) => !c.tick).map((c) => c.name);
            return (
              <ListItemButton key={i} onClick={() => setPicked(t)}>
                <ListItemText primary={`Table ${i + 1}`} secondary={names.join(', ')} secondaryTypographyProps={{ noWrap: true }} />
              </ListItemButton>
            );
          })}
        </List>
      ) : <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>This page has no table.</Typography>}
    </Popover>
  );
}

/** Beside Export in the top bar: the tables on this page, top to bottom. */
export function PageColumnsButton({ sx, text }: { sx?: object; text?: boolean }) {
  const host = useContext(HostContext);
  if (!host) return null;
  const open = (e: React.MouseEvent<HTMLElement>) => {
    const seen = new Set<string>();
    const tables = [...host.tables]
      .filter((t) => t.columns() && !!t.element()?.getClientRects().length)
      .sort((a, b) => (a.element()!.compareDocumentPosition(b.element()!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      // the same table repeated (one per agency) has one setting, so one line
      .filter((t) => { const k = t.columns()!.list.map((c) => c.id).join('|'); return seen.has(k) ? false : !!seen.add(k); });
    host.openMenu(e.currentTarget, tables);
  };
  if (text) {
    return <Button size="small" variant="outlined" startIcon={<ViewColumnRoundedIcon />} aria-haspopup="dialog" onClick={open} sx={sx}>Columns</Button>;
  }
  return (
    <Tooltip title="Columns (move, hide or show)">
      <IconButton aria-label="Columns of the tables on this page" aria-haspopup="dialog" size="small" onClick={open} sx={sx}>
        <ViewColumnRoundedIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

// ── Turned on once, in Layout ────────────────────────────────────────────────

const STORE_PREFIX = 'ac_columns:';
const stores = new Map<string, ColumnStore>();
/** One store per account: people share computers here, and one person's columns are not another's. */
export function columnStoreOf(userId: string): ColumnStore {
  let s = stores.get(userId);
  if (!s) { s = createColumnStore(window.localStorage, STORE_PREFIX + userId); stores.set(userId, s); }
  return s;
}

export function TableColumns({ userId, children }: { userId: string; children: ReactNode }) {
  const { pathname } = useLocation();
  const phone = useMediaQuery('(max-width:599.95px)');
  const store = columnStoreOf(userId);
  const page = pageKey(pathname);
  const [tables] = useState(() => new Set<TableHandle>());
  const [menu, setMenu] = useState<{ anchor: HTMLElement; tables: TableHandle[] } | null>(null);
  const host = useMemo<Host>(() => ({ store, page, phone, tables, openMenu: (anchor, list) => setMenu({ anchor, tables: list }) }), [store, page, phone, tables]);
  const none = useRef<TableHandle[]>([]).current;
  // redraw an open menu when a choice is saved
  useSyncExternalStore(store.subscribe, store.version);
  useEffect(() => { setMenu(null); }, [pathname]);
  return (
    <HostContext.Provider value={host}>
      <GlobalStyles styles={styles} />
      {children}
      <ColumnsPopover anchor={menu?.anchor ?? null} tables={menu?.tables ?? none} onClose={() => setMenu(null)} />
    </HostContext.Provider>
  );
}

const styles = (t: Theme) => ({
  'caption.ac-columns.ac-columns.ac-columns': { padding: 0, height: 0, lineHeight: 0, captionSide: 'top' },
  'caption.ac-columns > div': { position: 'sticky', right: 8, width: 30, height: 0, marginLeft: 'auto', zIndex: 6 },
  'caption.ac-columns button': {
    position: 'absolute', top: 5, right: 0, width: 28, height: 28, opacity: 0, transition: 'opacity .12s',
    color: t.palette.text.primary, backgroundColor: t.palette.background.paper, boxShadow: '0 1px 4px rgba(15,23,42,.28)',
  },
  'caption.ac-columns button:hover': { backgroundColor: t.palette.background.paper },
  'table:has(> thead:hover) > caption.ac-columns button, caption.ac-columns button:hover, caption.ac-columns button:focus-visible': { opacity: 1 },
  // No mouse to show it by, so it is always there: on a strip of its own, not over a heading.
  '@media (hover: none)': {
    'caption.ac-columns.ac-columns.ac-columns': { height: 28 },
    'caption.ac-columns button': { opacity: 1, top: 1, width: 26, height: 26, boxShadow: 'none', color: t.palette.text.secondary },
  },
  '@media print': { 'caption.ac-columns': { display: 'none' } },
  'th[draggable="true"]': { cursor: 'grab' },
  'th[data-dragged]': { opacity: 0.4 },
  'th[data-drop="before"], td[data-drop="before"]': { boxShadow: `inset 3px 0 0 0 ${t.palette.primary.main}` },
  'th[data-drop="after"], td[data-drop="after"]': { boxShadow: `inset -3px 0 0 0 ${t.palette.primary.main}` },
});

import { Autocomplete, Box, Checkbox, Chip, InputAdornment, Stack, TextField, Tooltip, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { num } from './reportBlocks';
import {
  CATEGORIES, CATEGORY_LABELS, QUICK, QUICK_KEYS, suggestionsFor,
  type Category, type CountedChoice, type Picks, type QuickKey, type Suggestion,
} from '../utils/agencyReportSearch';

/**
 * The search and filters of Agencies → Scores → Agency Report. What they mean is in
 * utils/agencyReportSearch.ts; these only draw it.
 */

type Choices = Record<Category, CountedChoice[]>;

/**
 * The search box. It searches as it is typed, like every other; under it come the sellers, projects,
 * areas... that match, and picking one sets that filter. While it is empty it shows what else it reads.
 */
export function ReportSearchBox({ query, choices, picks, onQuery, onPick }: {
  query: string; choices: Choices; picks: Picks;
  onQuery: (q: string) => void;
  /** A category was picked from the suggestions; `query` is what stays in the box. */
  onPick: (pick: { category: Category; value: string }, query: string) => void;
}) {
  const label = 'Search agency, seller, project, tag';
  return (
    <Autocomplete<Suggestion, false, false, true>
      freeSolo
      size="small"
      options={suggestionsFor(query, choices, picks)}
      // already matched by suggestionsFor
      filterOptions={(xs) => xs}
      groupBy={(s) => s.group}
      getOptionLabel={(s) => (typeof s === 'string' ? s : s.label)}
      getOptionKey={(s) => (typeof s === 'string' ? s : s.key)}
      value={null}
      inputValue={query}
      onInputChange={(_, v, reason) => { if (reason === 'input' || reason === 'clear') onQuery(v); }}
      onChange={(_, s) => {
        if (!s || typeof s === 'string') return; // Enter on plain words: the list already shows them
        if (s.pick) onPick(s.pick, s.query); else onQuery(s.query);
      }}
      sx={{ width: { xs: '100%', sm: 320 } }}
      renderOption={({ key, ...props }, s) => (
        <Box component="li" key={key} {...props}>
          <Typography variant="body2" noWrap sx={{ flex: 1 }}>{s.label}</Typography>
          {s.count !== undefined && <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{num(s.count)}</Typography>}
        </Box>
      )}
      renderInput={(params) => (
        <TextField {...params} placeholder={label}
          inputProps={{ ...params.inputProps, 'aria-label': label }}
          InputProps={{
            ...params.InputProps,
            startAdornment: <InputAdornment position="start" sx={{ ml: 0.5 }}><SearchIcon fontSize="small" /></InputAdornment>,
          }} />
      )}
    />
  );
}

/** One box per category, several choices in each. A category every agency is the same in is left out. */
export function CategoryBoxes({ choices, picks, onChange }: { choices: Choices; picks: Picks; onChange: (c: Category, values: string[]) => void }) {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} gap={1} flexWrap="wrap" useFlexGap role="group" aria-label="Filter by category">
      {CATEGORIES.filter((c) => choices[c].length > 1 || picks[c]?.length).map((c) => {
        const value = (picks[c] ?? []).map((v) => choices[c].find((x) => x.value === v) ?? { value: v, label: v, count: 0 });
        return (
          <Autocomplete
            key={c}
            multiple
            disableCloseOnSelect
            size="small"
            options={choices[c]}
            getOptionLabel={(o) => o.label}
            getOptionKey={(o) => o.value}
            isOptionEqualToValue={(a, b) => a.value === b.value}
            value={value}
            onChange={(_, v) => onChange(c, v.map((x) => x.value))}
            sx={{
              width: { xs: '100%', md: 176 },
              // one line however many are picked: the first by name and how many more
              '& .MuiAutocomplete-inputRoot': { flexWrap: 'nowrap' },
              '& .MuiAutocomplete-input': { minWidth: '24px !important' },
            }}
            slotProps={{ popper: { sx: { minWidth: 260 }, placement: 'bottom-start' } }}
            renderTags={(xs) => (
              <Typography variant="body2" noWrap sx={{ pl: 0.75, minWidth: 0 }}>
                {xs[0].label}{xs.length > 1 ? ` +${xs.length - 1}` : ''}
              </Typography>
            )}
            renderOption={({ key, ...props }, o, { selected }) => (
              <Box component="li" key={key} {...props} sx={{ opacity: o.count || selected ? 1 : 0.5 }}>
                <Checkbox size="small" checked={selected} tabIndex={-1} disableRipple sx={{ p: 0.5, mr: 0.5, ml: -1 }} />
                <Typography variant="body2" sx={{ flex: 1 }}>{o.label}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{num(o.count)}</Typography>
              </Box>
            )}
            renderInput={(params) => <TextField {...params} label={CATEGORY_LABELS[c]} />}
          />
        );
      })}
    </Stack>
  );
}

/** Ready-made searches, each with how many it would leave. Several together narrow further. */
export function QuickSearches({ on, counts, hide = [], onToggle }: {
  on: readonly QuickKey[]; counts: Record<QuickKey, number>;
  /** Ones this period cannot answer. */
  hide?: readonly QuickKey[];
  onToggle: (k: QuickKey) => void;
}) {
  return (
    <Stack direction="row" gap={0.75} flexWrap="wrap" useFlexGap alignItems="center" role="group" aria-label="Quick searches">
      {QUICK_KEYS.filter((k) => !hide.includes(k) || on.includes(k)).map((k) => {
        const active = on.includes(k);
        return (
          <Tooltip key={k} title={QUICK[k].hint}>
            <Chip size="small" clickable label={`${QUICK[k].label} ${num(counts[k])}`} color={active ? 'primary' : 'default'}
              variant={active ? 'filled' : 'outlined'} aria-pressed={active} disabled={!active && counts[k] === 0} onClick={() => onToggle(k)} />
          </Tooltip>
        );
      })}
    </Stack>
  );
}

import { type ReactNode } from 'react';
import { Box, ToggleButtonGroup, ToggleButton } from '@mui/material';
import { useSearchParams } from 'react-router-dom';

export interface HubTab { key: string; label: string; icon?: ReactNode; render: () => ReactNode }

// Pill-style sub-page selector (synced with ?section= in the URL) — groups several related pages into one
// Uses the 'section' param to avoid clashing with ?tab= that some child pages use internally
export default function HubTabs({ tabs, param = 'section' }: { tabs: HubTab[]; param?: string }) {
  const [sp, setSp] = useSearchParams();
  const active = sp.get(param) ?? tabs[0].key;
  const cur = tabs.find((t) => t.key === active) ?? tabs[0];
  return (
    <Box>
      <ToggleButtonGroup
        size="small"
        exclusive
        aria-label="Sections"
        value={cur.key}
        /**
         * Switching a section PUSHES, so Back returns to the section you were reading.
         *
         * It used to replace, which threw the previous section away: Back from the fourth tab of
         * Reports left the page entirely instead of stepping back through the tabs you had opened.
         * Every hub shares this component, so one line decided it for Reports, Agency, AI and Venio
         * at once. Filters elsewhere still replace on purpose — a text box synced to the URL would
         * otherwise leave one history entry per keystroke.
         */
        onChange={(_, v) => { if (v) { const n = new URLSearchParams(sp); n.set(param, v); setSp(n); } }}
        sx={{ mb: 2, flexWrap: 'wrap', gap: 0.5, '& .MuiToggleButton-root': { border: '1px solid', borderColor: 'divider', borderRadius: '999px !important', px: 2, py: 0.6, textTransform: 'none' } }}
      >
        {tabs.map((t) => (
          <ToggleButton key={t.key} value={t.key} sx={{ gap: 0.6 }}>
            {t.icon}{t.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Box>{cur.render()}</Box>
    </Box>
  );
}

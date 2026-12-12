import { createContext, useContext, useState, type ReactNode } from 'react';
import { Box, Container, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import type { Lang } from '../../api/events';

const LangCtx = createContext<{ lang: Lang; tx: (th: string, en: string) => string }>({ lang: 'th', tx: (th) => th });
export const usePubLang = () => useContext(LangCtx);

/** Chrome for the public (no login) pages: bilingual, mobile first. Language choice is remembered on the device only. */
export default function PublicShell({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('evt_lang') === 'en' ? 'en' : 'th'));
  const pick = (l: Lang | null) => { if (l) { setLang(l); localStorage.setItem('evt_lang', l); } };
  return (
    <LangCtx.Provider value={{ lang, tx: (th, en) => (lang === 'th' ? th : en) }}>
      <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
        <Box sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
          <Container maxWidth="sm" sx={{ py: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography fontWeight={700}>CHAITHANIN Events</Typography>
            <ToggleButtonGroup size="small" exclusive value={lang} onChange={(_, v) => pick(v)} aria-label="language">
              <ToggleButton value="th">ไทย</ToggleButton><ToggleButton value="en">EN</ToggleButton>
            </ToggleButtonGroup>
          </Container>
        </Box>
        <Container maxWidth="sm" sx={{ py: 3 }}>{children}</Container>
      </Box>
    </LangCtx.Provider>
  );
}

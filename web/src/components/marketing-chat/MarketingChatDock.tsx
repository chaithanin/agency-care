import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Fab } from '@mui/material';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import MarketingChatPanel, { useMarketingChat } from './MarketingChatPanel';
import { onMarketingPage } from './marketingChat';

/**
 * The Marketing AI chat's button on every Marketing page (owner, 2027-01-02). Mounted once, in
 * Layout, like ChatDock: it shows on the pages of the Marketing menu and the Marketing Report, for the
 * people the server lets chat (it asks /marketing-chat/status first), and opens the same conversation
 * as the item window's bar, without a form to fill. The conversation stays while moving between
 * Marketing pages in this tab.
 */
export default function MarketingChatDock() {
  const loc = useLocation();
  const on = onMarketingPage(loc.pathname, loc.search);
  const chat = useMarketingChat({ enabled: on, storageKey: 'marketingChat.v1.pages', context: () => ({ path: loc.pathname, item: null }) });
  const [open, setOpen] = useState(false);
  if (!on || !chat.status) return null;
  return (
    <>
      <Fab
        variant="extended" color="secondary" onClick={() => setOpen(true)} aria-label="Open the Marketing AI chat"
        sx={{ position: 'fixed', right: { xs: 16, md: 24 }, bottom: { xs: 'calc(16px + var(--page-bar-bottom-h, 0px))', md: 24 }, zIndex: (t) => t.zIndex.speedDial, displayPrint: 'none', textTransform: 'none', fontWeight: 800, fontSize: 16 }}
      >
        <AutoAwesomeRoundedIcon sx={{ mr: 1 }} />Ask AI
      </Fab>
      {open && <MarketingChatPanel chat={chat} onClose={() => setOpen(false)} title="Marketing AI" />}
    </>
  );
}

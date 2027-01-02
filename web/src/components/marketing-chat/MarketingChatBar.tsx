import { useState } from 'react';
import { Box, Chip, IconButton, InputBase } from '@mui/material';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import MarketingChatPanel, { useMarketingChat } from './MarketingChatPanel';
import type { FillHandler, PageContext } from './marketingChat';

/**
 * The chat IN the Content item window's bottom bar (owner, 2027-01-02, twice: "we need to show the chat
 * every time as we are here we can add data from the chat"). Always there, in a new item and a saved
 * one alike: a box to type in, the AI's chip and Send. Sending opens the conversation, which fills the
 * form as it answers (Undo puts it back); the person still presses Save. It never saves by itself.
 */
export default function MarketingChatBar({ context, onFill }: { context: () => PageContext; onFill: FillHandler }) {
  const chat = useMarketingChat({ storageKey: null, context, onFill });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (!chat.status) return null;
  const name = chat.status.providers.find((p) => p.id === chat.provider)?.name ?? 'AI';
  const go = () => {
    const t = text.trim();
    setOpen(true);
    if (t.length < 2) return;
    setText('');
    void chat.send(t);
  };
  return (
    <>
      <Box
        className="marketing-chat-bar"
        // its own line on a phone (under the save status), the middle of the bar on a computer
        sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0, flex: { xs: '1 0 100%', md: '1 1 auto' }, border: 1, borderColor: 'secondary.main', borderRadius: 999, pl: 0.5, pr: 0.25, minHeight: 44, bgcolor: 'background.paper' }}
      >
        <Chip
          size="small" color="secondary" icon={<AutoAwesomeRoundedIcon />} label={name} onClick={() => setOpen(true)}
          aria-label={`Open the AI chat (${name})`} sx={{ fontWeight: 700, flexShrink: 0 }}
        />
        <InputBase
          value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask AI to fill this…"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }}
          inputProps={{ maxLength: 1000, 'aria-label': 'Ask the AI to fill this item' }}
          sx={{ flex: 1, minWidth: 0, fontSize: 16, px: 0.5 }}
        />
        <IconButton color="secondary" onClick={go} aria-label="Send to the AI" sx={{ width: 40, height: 40 }}>
          <SendRoundedIcon />
        </IconButton>
      </Box>
      {open && <MarketingChatPanel chat={chat} onClose={() => setOpen(false)} title="AI for this item" />}
    </>
  );
}

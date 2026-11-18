import { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Paper, Stack, TextField, Typography,
} from '@mui/material';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import SmartToyRoundedIcon from '@mui/icons-material/SmartToyRounded';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../api/client';

/**
 * Ask the assistant — a chat that helps employees use the application (owner, 2026-10-27).
 *
 * Lives inside Employee Chat, where people already go to ask a colleague ("ย้ายไปที่ employee chat").
 * Opened by the Ask-AI box at the top of that page, and it fills the conversation pane, so asking
 * the assistant looks and works like asking a person.
 *
 * It answers from a reference generated out of the application's own menu, so it cannot describe a
 * screen that does not exist. It has no access to customer, deal, agency or employee data: a
 * question asking for a figure or a name is refused with the screen where the person can look it
 * up, and the page shows that refusal as an ordinary answer rather than an error, because being
 * told where to go is a useful reply.
 *
 * Deliberately not persisted between sessions. The server keeps the questions for 90 days for
 * retention and cost reasons; the conversation on screen is this visit only.
 */

interface Turn {
  role: 'you' | 'assistant';
  text: string;
  refused?: boolean;
  /** Screen paths the answer named, turned into links so the reply is one click from useful. */
  paths?: string[];
}

interface AskResponse {
  answer: string; refused: boolean; reason?: string; model: string; tokensIn: number; tokensOut: number;
}

const EXAMPLES = [
  'What is the Agency Matrix for?',
  'Where do I write up an office visit?',
  'Why can a closer not open Audit?',
  'What is the My Day page?',
];

/** Paths the answer mentioned, so they can be offered as links. */
const pathsIn = (s: string) => [...new Set(
  [...s.matchAll(/(?:^|[\s(])(\/[a-z0-9/?=&_-]{2,})/gi)].map((m) => m[1].replace(/[.,)]$/, '')),
)];

export default function AssistantPanel({ initialQuestion, onClose }: {
  /** Asked once on mount — the question typed in the bar at the top of Employee Chat. */
  initialQuestion?: string;
  onClose?: () => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [turns, busy]);

  // The question typed in the bar at the top of Employee Chat, asked once. `asked` guards a
  // double-ask in React's development double-render, which would cost two model calls.
  const asked = useRef(false);
  useEffect(() => {
    if (!initialQuestion || asked.current) return;
    asked.current = true;
    void ask(initialQuestion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuestion]);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    setErr(null);
    setQ('');
    setTurns((t) => [...t, { role: 'you', text }]);
    setBusy(true);
    try {
      const r = await api.post<AskResponse>('/assistant/ask', { question: text });
      setTurns((t) => [...t, {
        role: 'assistant', text: r.data.answer, refused: r.data.refused, paths: pathsIn(r.data.answer),
      }]);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 820, mx: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={0.5}>
        <SmartToyRoundedIcon color="primary" />
        <Typography variant="h6" fontWeight={700}>Ask the assistant</Typography>
        <Box flexGrow={1} />
        {onClose && <Button size="small" onClick={onClose}>Back to chat</Button>}
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2}>
        <b>Work questions only.</b> It knows how this application works — every screen, who can reach
        it, and what each one is for. It has no access to customer, deal or agency data, so it will
        point you at the screen instead of guessing a number, and it will decline anything that is
        not about your work.
      </Typography>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr(null)}>{err}</Alert>}

      {turns.length === 0 && (
        <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2 }}>
          <Typography variant="body2" fontWeight={600} mb={1}>Try one of these</Typography>
          <Stack direction="row" gap={1} flexWrap="wrap" useFlexGap>
            {EXAMPLES.map((e) => (
              <Chip key={e} label={e} variant="outlined" size="small" onClick={() => ask(e)} clickable />
            ))}
          </Stack>
        </Paper>
      )}

      <Stack spacing={1.5} mb={2}>
        {turns.map((t, i) => (
          <Paper
            key={i}
            variant="outlined"
            sx={{
              p: 1.75, borderRadius: 2, maxWidth: '92%',
              alignSelf: t.role === 'you' ? 'flex-end' : 'flex-start',
              bgcolor: t.role === 'you' ? 'action.hover' : 'background.paper',
              // a refusal is a real answer, not an error - it tells you where to look instead
              borderLeft: t.refused ? '4px solid' : undefined,
              borderColor: t.refused ? 'info.main' : undefined,
            }}
          >
            <Typography variant="caption" color="text.secondary">
              {t.role === 'you' ? 'You' : 'Assistant'}
            </Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{t.text}</Typography>
            {!!t.paths?.length && (
              <Stack direction="row" gap={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                {t.paths.map((p) => (
                  <Chip key={p} size="small" label={p} component={RouterLink} to={p} clickable variant="outlined" />
                ))}
              </Stack>
            )}
          </Paper>
        ))}
        {busy && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ alignSelf: 'flex-start', px: 1 }}>
            <CircularProgress size={14} />
            <Typography variant="caption" color="text.secondary">Thinking…</Typography>
          </Stack>
        )}
        <div ref={endRef} />
      </Stack>

      <Paper variant="outlined" sx={{ p: 1, borderRadius: 2, position: 'sticky', bottom: 8 }}>
        <Stack direction="row" spacing={1}>
          <TextField
            fullWidth size="small" value={q} disabled={busy}
            placeholder="Ask how something works…"
            inputProps={{ maxLength: 500 }}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(q); } }}
          />
          <Button variant="contained" disabled={busy || !q.trim()} onClick={() => ask(q)} startIcon={<SendRoundedIcon />}>
            Ask
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
}

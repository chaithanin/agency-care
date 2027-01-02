import { useEffect, useRef, useState } from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Box, Button, FormControlLabel, Radio, RadioGroup, Stack, Typography,
} from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import MusicNoteRoundedIcon from '@mui/icons-material/MusicNoteRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import {
  BEEP_TONES, RING_TONES, readTone, testTone, writeTone, type ToneKind,
} from '../utils/ringTone';

const store = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

const labelOf = (kind: ToneKind, id: string) => (kind === 'ring' ? RING_TONES : BEEP_TONES).find((t) => t.id === id)?.label ?? id;

/**
 * Ringing sound (owner, 2027-01-02: "How i can choose the ringing sound?"). Two choices, kept on this
 * device: the ring of a notification to answer, and the short sound of every other one. Test plays a tone
 * once, and that tap also lets the page make sound. Nothing saved means today's sounds.
 *
 * It is the sound of the open app only. A closed phone shows the push with its own notification sound,
 * which is set in the phone's settings - a web page cannot choose it.
 */
export default function RingingSoundSettings() {
  const [ring, setRing] = useState<string>(() => readTone(store(), 'ring'));
  const [short, setShort] = useState<string>(() => readTone(store(), 'beep'));
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);

  const choose = (kind: ToneKind, id: string) => {
    writeTone(store(), kind, id);
    if (kind === 'ring') setRing(id); else setShort(id);
  };
  const test = async (kind: ToneKind, id: string) => {
    stop.current();
    stop.current = await testTone(kind, id);
  };

  const column = (kind: ToneKind, title: string, hint: string, value: string, options: readonly { id: string; label: string }[]) => (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="subtitle2" fontWeight={700}>{title}</Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>{hint}</Typography>
      <RadioGroup aria-label={title} value={value} onChange={(e) => choose(kind, e.target.value)}>
        {options.map((t, i) => (
          <Stack key={t.id} direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
            <FormControlLabel value={t.id} control={<Radio size="small" />} label={i === 0 ? `${t.label} (default)` : t.label} />
            <Button size="small" startIcon={<PlayArrowRoundedIcon />} onClick={() => void test(kind, t.id)} aria-label={`Test ${t.label}`}>
              Test
            </Button>
          </Stack>
        ))}
      </RadioGroup>
    </Box>
  );

  return (
    <Accordion variant="outlined" disableGutters sx={{ mb: 2, borderRadius: 1 }}>
      <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />} aria-controls="ringing-sound" id="ringing-sound-header">
        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
          <MusicNoteRoundedIcon color="primary" fontSize="small" />
          <Typography fontWeight={700}>Ringing sound</Typography>
          <Typography variant="body2" color="text.secondary" noWrap>
            {labelOf('ring', ring)} · {labelOf('beep', short)}
          </Typography>
        </Stack>
      </AccordionSummary>
      <AccordionDetails id="ringing-sound">
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          These are the sounds of this app while it is open, on this device. When the app is closed, the phone plays its own notification sound, set in the phone&apos;s settings.
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3}>
          {column('ring', 'Ring', 'Tasks, plans, follow-ups and chat lines to answer', ring, RING_TONES)}
          {column('beep', 'Short sound', 'Every other notification', short, BEEP_TONES)}
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
          Phones ring 09:00–18:00 on your working days. What comes in outside those hours waits in the bell without a sound, and rings once at 09:00.
        </Typography>
      </AccordionDetails>
    </Accordion>
  );
}

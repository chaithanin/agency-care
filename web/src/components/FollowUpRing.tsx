import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Dialog, Stack, Typography } from '@mui/material';
import PhoneInTalkRoundedIcon from '@mui/icons-material/PhoneInTalkRounded';
import VolumeUpRoundedIcon from '@mui/icons-material/VolumeUpRounded';
import { api, errMsg } from '../api/client';
import { subscribeRealtime } from '../realtime/realtime';
import { LATER_CHOICES, addCall, mergeCalls, soundMsLeft, type RingCall, type ShownCall } from '../utils/followUpRing';
import { followUpWhen } from '../utils/followUp';
import { RING_CYCLE_SECONDS, ringLikeAPhone, soundIsOn, turnOnSound, unlockSoundOnTap, vibrateLikeAPhone } from '../utils/ringTone';
import { toast } from './toast';

/**
 * A follow-up whose time has come rings like a telephone over the whole screen (owner, 2026-12-08: "will be
 * ringing long ring for the seller and he needs to answer"). It has no close button: Answer opens the
 * activity, Later asks when to ring again. The sound lasts a minute; then the call stays on the screen,
 * silent, and the server rings again five minutes later until it is answered.
 *
 * Mounted once in Layout. The page under it keeps what was typed in it. The ring is the tone this device
 * chose on the Notifications page (ringTone.ts); the server rings only inside the person's ringing hours.
 */
export default function FollowUpRing() {
  const navigate = useNavigate();
  const [calls, setCalls] = useState<ShownCall[]>([]);
  const [silent, setSilent] = useState(false);
  const drop = useCallback((id: string) => setCalls((list) => list.filter((c) => c.id !== id)), []);

  useEffect(() => unlockSoundOnTap(), []);

  useEffect(() => {
    // Not reported when it fails: there is nothing to look at, and the next ring comes by itself.
    const ask = () => api.get<RingCall[]>('/seller-follow-ups/ringing')
      .then((r) => { if (Array.isArray(r.data)) setCalls((list) => mergeCalls(list, r.data, Date.now())); }).catch(() => {});
    const awake = () => { if (document.visibilityState === 'visible') void ask(); };
    void ask(); // opened in the middle of a ring, or from the push on a closed phone
    document.addEventListener('visibilitychange', awake);
    const offRing = subscribeRealtime('@followup:ring', (c) => setCalls((list) => addCall(list, c as RingCall, Date.now())));
    const offStop = subscribeRealtime('@followup:stop', (c) => drop((c as { id: string }).id));
    return () => { document.removeEventListener('visibilitychange', awake); offRing(); offStop(); };
  }, [drop]);

  // one sound for however many calls there are
  const soundUntil = Math.max(0, ...calls.map((c) => c.soundUntil));
  useEffect(() => {
    const cycles = Math.ceil(soundMsLeft(calls, Date.now()) / 1000 / RING_CYCLE_SECONDS);
    if (!cycles) return undefined;
    const stopSound = ringLikeAPhone(cycles);
    const stopShake = vibrateLikeAPhone(cycles);
    // a moment later, because turning the sound on takes one
    const check = setTimeout(() => setSilent(!soundIsOn()), 400);
    return () => { clearTimeout(check); stopSound(); stopShake(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soundUntil]);

  const call = calls[0];
  if (!call) return null;

  // The call leaves the screen whatever the server says: nobody may be locked behind it with no signal.
  const answer = async () => {
    drop(call.id);
    const link = await api.post<{ link?: string }>(`/seller-follow-ups/${call.id}/answer`).then((r) => r.data?.link)
      .catch((e) => { toast.error(`It may ring again: ${errMsg(e)}`); return undefined; });
    navigate(link ?? call.link);
  };
  const later = async (minutes: number, label: string) => {
    drop(call.id);
    await api.post(`/seller-follow-ups/${call.id}/later`, { minutes })
      .then(() => toast.success(`It rings again in ${label}`))
      .catch((e) => toast.error(`It may ring again sooner: ${errMsg(e)}`));
  };

  return (
    <Dialog open fullScreen aria-labelledby="follow-up-ring-title" sx={{ zIndex: (th) => th.zIndex.snackbar + 2 }}>
      <Stack alignItems="center" justifyContent="center" spacing={2.5} sx={{ flex: 1, p: 3, textAlign: 'center' }}>
        <Box sx={{
          width: 112, height: 112, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'error.main', color: 'error.contrastText',
          animation: 'follow-up-ring 3s ease-in-out infinite',
          '@keyframes follow-up-ring': {
            '0%, 34%, 100%': { transform: 'rotate(0)' },
            '3%, 9%, 23%, 29%': { transform: 'rotate(-12deg)' },
            '6%, 12%, 26%, 32%': { transform: 'rotate(12deg)' },
          },
          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
        }}>
          <PhoneInTalkRoundedIcon sx={{ fontSize: 60 }} />
        </Box>
        <Typography variant="h6" component="p" color="error.main" fontWeight={800}>Follow up now</Typography>
        <Typography id="follow-up-ring-title" variant="h4" component="h2" fontWeight={800} sx={{ overflowWrap: 'anywhere' }}>{call.who || call.label}</Typography>
        <Typography variant="h6" component="p" color="text.secondary">{call.label} · {followUpWhen(call)}</Typography>

        {silent && (
          <Button variant="outlined" startIcon={<VolumeUpRoundedIcon />} onClick={() => void turnOnSound().then((on) => setSilent(!on))}>
            The sound is off in this browser. Turn it on
          </Button>
        )}

        {/* not focused by itself: somebody typing would answer it with the next Enter */}
        <Button variant="contained" color="success" size="large" startIcon={<PhoneInTalkRoundedIcon />} onClick={() => void answer()}
          sx={{ width: '100%', maxWidth: 360, minHeight: 64, fontSize: 20, fontWeight: 800 }}>
          Answer
        </Button>
        <Box sx={{ width: '100%', maxWidth: 360 }}>
          <Typography variant="body1" sx={{ mb: 1 }}>Later, ring again in</Typography>
          <Stack direction="row" spacing={1}>
            {LATER_CHOICES.map((c) => (
              <Button key={c.minutes} fullWidth variant="outlined" onClick={() => void later(c.minutes, c.label)} sx={{ minHeight: 52, px: 0.5, whiteSpace: 'nowrap' }}>
                {c.label}
              </Button>
            ))}
          </Stack>
        </Box>
        {calls.length > 1 && <Typography variant="body1" color="text.secondary">{calls.length - 1} more waiting</Typography>}
      </Stack>
    </Dialog>
  );
}

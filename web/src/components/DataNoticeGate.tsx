import { forwardRef, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Paper, Typography,
  type PaperProps,
} from '@mui/material';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { businessToday } from '../utils/today';
import {
  NOTICE_VERSION, type NoticeStatus,
  dayMayHaveTurned, decide, noticeKey, openAtOnce, readMemory, recheckDelay, remember,
} from '../utils/dataNotice';

/**
 * The daily data-property warning (owner, 2026-12-10).
 *
 * On the first visit of each Asia/Bangkok day every account sees this warning and cannot use the
 * app until the one button is pressed. The rules (when it shows, what the browser remembers, what
 * happens when the server cannot be reached) are in utils/dataNotice.ts; the record and the day
 * are the server's (api/src/data-notice).
 *
 * It sits around the whole signed-in app in App.tsx, so nothing behind it loads before the warning
 * is accepted: no page, no data, and not the daily notification summary (DailyBriefDialog), which
 * would otherwise open on top of it. The login page and the public LINE pages are outside it.
 *
 * Once the app has been shown it stays mounted. When the day turns while the app is open, the
 * warning comes up OVER it, so nothing half-typed is lost.
 *
 * "View as": the server answers for the administrator at the keyboard, who accepted before
 * opening it, so it does not ask again. The mobile app does not show this warning and is not
 * blocked by it: only this screen is.
 */

/**
 * The words, exactly as the owner wrote them, in Thai and then in English (owner, 2026-12-11:
 * "ขอเป็น 2 ภาษา" - in two languages).
 *
 * Thai on purpose. CONTRIBUTING.md keeps the interface in English, but this is a legal warning
 * worded by the owner and it must read the same for everybody, so `translate="no"` keeps Google
 * Translate (GoogleTranslate.tsx) from rewriting either language. Change NOTICE_VERSION with the words.
 */
const TITLE = '⚠️ คำเตือน: ข้อมูลเป็นทรัพย์สินของบริษัท';
const BODY = 'ข้อมูลทั้งหมดในระบบนี้ถือเป็นทรัพย์สินของบริษัท ห้ามคัดลอก ดาวน์โหลด ส่งออก เผยแพร่ หรือส่งต่อให้บุคคลภายนอกโดยไม่ได้รับอนุญาต หากฝ่าฝืนนโยบาย บริษัทจะดำเนินการทางวินัยและดำเนินคดีตามกฎหมายอย่างถึงที่สุด';
const TITLE_EN = 'Warning: All data is company property';
const BODY_EN = 'All data in this system is the property of the company. Copying, downloading, exporting, publishing or passing it on to any outside party without permission is prohibited. Any breach of this policy will result in disciplinary action and legal proceedings to the fullest extent of the law.';
const ACCEPT = 'รับทราบและยอมรับ (Acknowledge & Accept)';
/** The large word above the card, on the dimmed screen (owner, 2026-12-12: "add message here in big Attention"). */
const ATTENTION = 'ATTENTION';

/** How soon to try again after the server could not be reached. */
const RETRY_MS = 5 * 60_000;
/** Coming back to the tab asks the server at most this often. */
const MIN_RECHECK_MS = 60_000;

type Phase = 'checking' | 'ask' | 'open';
type LastCheck = { atMs: number; msUntilNextDay: number; date: string };

function isNoticeAnswer(v: unknown): v is NoticeStatus {
  const s = v as NoticeStatus | null;
  return !!s && typeof s.date === 'string' && typeof s.accepted === 'boolean' && typeof s.msUntilNextDay === 'number';
}

/**
 * The dialog's card with the large ATTENTION sign above it.
 *
 * MUI gives this component the card's own class names and props (role="dialog", aria-*), and they
 * go to the inner Paper unchanged, so the card looks and behaves as before. The sign sits outside
 * the card, on the dimmed screen. When the window is short, the card shrinks and its text scrolls,
 * as before; the sign stays visible.
 *
 * The warning mark in the sign blinks (owner, 2026-12-25: "ทำเครื่องหมายตกใจสีแดงให้กระพริบ" - make the
 * red exclamation mark blink). Once every 1.2 seconds, well under the three flashes a second that
 * can set off a seizure; only the mark, not the word; and it stays still on a device set to reduce
 * motion, as the app's other moving signs do.
 */
const AttentionPaper = forwardRef<HTMLDivElement, PaperProps>(function AttentionPaper(props, ref) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', maxHeight: '100%', pt: { xs: 1.5, sm: 2 } }}>
      <Box
        lang="en"
        sx={{
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center',
          gap: { xs: 1, sm: 1.5 },
          px: { xs: 2.5, sm: 4 },
          py: { xs: 0.75, sm: 1 },
          borderRadius: 999,
          bgcolor: '#DC2626',
          color: '#FFFFFF',
          fontWeight: 800,
          fontSize: { xs: 30, sm: 46 },
          lineHeight: 1.15,
          letterSpacing: '0.14em',
          boxShadow: '0 10px 30px rgba(220, 38, 38, 0.45)',
          userSelect: 'none',
        }}
      >
        <WarningAmberRoundedIcon
          aria-hidden
          sx={{
            fontSize: '1em',
            animation: 'attention-blink 1.2s ease-in-out infinite',
            '@keyframes attention-blink': {
              '0%, 50%, 100%': { opacity: 1 },
              '65%, 85%': { opacity: 0.1 },
            },
            '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          }}
        />
        {ATTENTION}
      </Box>
      <Paper ref={ref} {...props} />
    </Box>
  );
});

function DataNoticeDialog({ open, busy, onAccept }: { open: boolean; busy: boolean; onAccept: () => void }) {
  return (
    <Dialog
      open={open}
      // Only the button closes it: no Escape, no click outside.
      onClose={() => undefined}
      disableEscapeKeyDown
      maxWidth="sm"
      fullWidth
      scroll="paper"
      PaperComponent={AttentionPaper}
      aria-labelledby="data-notice-title"
      aria-describedby="data-notice-body"
      translate="no"
      className="notranslate"
      // Above every other dialog, menu, snackbar and tooltip the app may have open at midnight.
      sx={{ zIndex: (t) => t.zIndex.tooltip + 1 }}
      // When it comes up over an open app (a new day), what is behind it is not readable either.
      slotProps={{ backdrop: { sx: { bgcolor: 'rgba(15, 23, 42, 0.78)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' } } }}
      PaperProps={{
        sx: {
          // Only the top edge in the warning colour; the theme keeps its own line on the others.
          borderTopWidth: 6,
          borderTopStyle: 'solid',
          borderTopColor: 'error.main',
          borderRadius: 3,
          m: { xs: 1.5, sm: 4 },
          width: { xs: 'calc(100% - 24px)', sm: '100%' },
        },
      }}
    >
      <DialogTitle
        id="data-notice-title"
        sx={{ fontWeight: 700, fontSize: { xs: 18, sm: 21 }, lineHeight: 1.45, color: 'error.main', overflowWrap: 'anywhere' }}
      >
        <Box component="span" lang="th" sx={{ display: 'block' }}>{TITLE}</Box>
        <Box component="span" lang="en" sx={{ display: 'block', fontSize: { xs: 16, sm: 18 }, mt: 0.25 }}>{TITLE_EN}</Box>
      </DialogTitle>
      <DialogContent>
        <Box id="data-notice-body">
          <Typography lang="th" sx={{ fontSize: { xs: 15, sm: 16 }, lineHeight: 1.85, overflowWrap: 'anywhere' }}>
            {BODY}
          </Typography>
          <Divider sx={{ my: 1.5 }} />
          <Typography lang="en" sx={{ fontSize: { xs: 15, sm: 16 }, lineHeight: 1.75, overflowWrap: 'anywhere' }}>
            {BODY_EN}
          </Typography>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 2, sm: 3 }, pb: { xs: 2, sm: 3 }, pt: 1 }}>
        <Button
          variant="contained"
          size="large"
          fullWidth
          autoFocus
          disabled={busy}
          onClick={onAccept}
          startIcon={busy ? <CircularProgress size={18} color="inherit" /> : undefined}
          sx={{ py: 1.25, whiteSpace: 'normal', lineHeight: 1.4, fontWeight: 700 }}
        >
          {ACCEPT}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function DataNoticeGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? '';

  // Accepted earlier today in this browser: show the app at once while the server is asked.
  const [phase, setPhase] = useState<Phase>(() => (userId && openAtOnce(userId) ? 'open' : 'checking'));
  const [appShown, setAppShown] = useState(phase === 'open');
  const [busy, setBusy] = useState(false);

  const phaseRef = useRef(phase);
  const lastCheck = useRef<LastCheck | null>(null);
  const lastAttemptMs = useRef(0);
  const inFlight = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const checkRef = useRef<() => Promise<void>>(async () => undefined);

  const show = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
    if (next === 'open') setAppShown(true);
  }, []);

  const schedule = useCallback((ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void checkRef.current(); }, ms);
  }, []);

  /** The server answered: remember when, and ask again when its day ends. */
  const learned = useCallback((s: NoticeStatus) => {
    lastCheck.current = { atMs: Date.now(), msUntilNextDay: s.msUntilNextDay, date: s.date };
    schedule(recheckDelay(s.msUntilNextDay));
  }, [schedule]);

  /**
   * Send the acceptance. If it cannot be recorded the person is still let in (they pressed it);
   * the browser keeps it as not sent and tries again at the next check.
   */
  const record = useCallback(async () => {
    try {
      const { data } = await api.post('/data-notice/accept', { version: NOTICE_VERSION });
      if (!isNoticeAnswer(data) || !data.accepted) throw new Error('not recorded');
      remember(userId, { date: data.date, synced: true });
      learned(data);
    } catch {
      const known = lastCheck.current;
      const date = known && !dayMayHaveTurned(known, Date.now()) ? known.date : businessToday();
      remember(userId, { date, synced: false });
      schedule(RETRY_MS);
    }
  }, [userId, learned, schedule]);

  const check = useCallback(async () => {
    if (!userId || inFlight.current) return;
    inFlight.current = true;
    lastAttemptMs.current = Date.now();
    try {
      let status: NoticeStatus | null = null;
      try {
        const { data } = await api.get('/data-notice/today');
        status = isNoticeAnswer(data) ? data : null;
      } catch {
        status = null;
      }
      if (status) learned(status);
      else schedule(RETRY_MS);

      const next = decide(status, readMemory(userId));
      if (next === 'sync') {
        // Accepted earlier today, but the record failed then: send it again, do not ask again.
        void record();
        show('open');
        return;
      }
      if (next === 'open' && status) remember(userId, { date: status.date, synced: true });
      show(next);
    } finally {
      inFlight.current = false;
    }
  }, [userId, learned, record, schedule, show]);

  useEffect(() => { checkRef.current = check; }, [check]);

  useEffect(() => {
    if (!userId) return undefined;
    void check();

    // A hidden tab or a sleeping phone runs no timers: coming back checks whether the day turned.
    const onBack = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastAttemptMs.current < MIN_RECHECK_MS) return;
      if (dayMayHaveTurned(lastCheck.current, Date.now())) void check();
    };
    // Accepted in another tab: this one stops asking.
    const onStorage = (e: StorageEvent) => {
      if (e.key === noticeKey(userId) && phaseRef.current === 'ask') void check();
    };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
      window.removeEventListener('storage', onStorage);
      window.clearTimeout(timer.current);
    };
  }, [userId, check]);

  const accept = async () => {
    setBusy(true);
    try {
      await record();
    } finally {
      setBusy(false);
      show('open');
    }
  };

  const dialog = <DataNoticeDialog open={phase === 'ask'} busy={busy} onAccept={() => { void accept(); }} />;

  if (!appShown) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
        {phase === 'checking' && <CircularProgress />}
        {dialog}
      </Box>
    );
  }
  return (
    <>
      {children}
      {dialog}
    </>
  );
}

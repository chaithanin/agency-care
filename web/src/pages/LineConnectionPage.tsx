import { useEffect, useState } from 'react';
import {
  Box, Typography, Paper, Button, Stack, Alert, CircularProgress,
  Card, CardContent, Divider, Chip, IconButton, Tooltip,
} from '@mui/material';
import LinkIcon from '@mui/icons-material/Link';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { api, errMsg } from '../api/client';
import { LINE_OA_ADD_FRIEND_URL, LINE_OA_BASIC_ID } from '../config/lineOa';
import { confirmAction } from '../components/confirm';
import LoadError from '../components/LoadError';

interface MeData {
  id: string; name: string; email: string;
  employee?: { id: string; code: string; lineUserId?: string; telegramChatId?: string; whatsappNumber?: string; wecomUserId?: string };
}

export default function LineConnectionPage() {
  const [me, setMe] = useState<MeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [linking, setLinking] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const r = await api.get<MeData>('/auth/me');
      setMe(r.data);
      setLoadErr(null);
    } catch (e) { setLoadErr(errMsg(e)); }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const handleLinkLine = async () => {
    setLinking(true); setErr(''); setMsg('');
    try {
      const r = await api.get<{ liffUrl: string }>('/auth/line-link-token');
      window.open(r.data.liffUrl, '_blank');
      setMsg('LINE opened. Please return to this app after linking is complete.');

      // poll every 2 seconds for 5 minutes
      let tries = 0;
      const timer = setInterval(async () => {
        tries++;
        const fresh = await api.get<MeData>('/auth/me').catch(() => null);
        if (fresh?.data?.employee?.lineUserId) {
          clearInterval(timer);
          setMe(fresh.data);
          setMsg('LINE account linked successfully!');
        }
        if (tries >= 150) clearInterval(timer);
      }, 2000);
    } catch (e) { setErr(errMsg(e)); }
    setLinking(false);
  };

  const handleUnlinkLine = async () => {
    if (!(await confirmAction({ title: 'Unlink LINE account?', message: 'You will stop receiving Agency Care notifications on LINE until you link it again.', confirmLabel: 'Unlink', destructive: true }))) return;
    setErr(''); setMsg('');
    try {
      await api.delete('/auth/unlink-line');
      setMsg('LINE account unlinked successfully.');
      load();
    } catch (e) { setErr(errMsg(e)); }
  };

  const handleAddLineOA = () => {
    // Open LINE chat with the OA (real Bot basic ID — see config/lineOa)
    window.open(LINE_OA_ADD_FRIEND_URL, '_blank');
  };

  // ── Telegram ──────────────────────────────────────────────────────────────
  const [tgLinking, setTgLinking] = useState(false);
  const handleLinkTelegram = async () => {
    setTgLinking(true); setErr(''); setMsg('');
    try {
      const r = await api.get<{ deepLink: string; configured: boolean }>('/auth/telegram-link-token');
      if (!r.data.configured || !r.data.deepLink) {
        setErr('Telegram is not configured yet on the server (missing bot). Please contact an admin.');
        setTgLinking(false);
        return;
      }
      window.open(r.data.deepLink, '_blank');
      setMsg('Telegram opened. Tap START in the bot to finish linking, then come back.');
      let tries = 0;
      const timer = setInterval(async () => {
        tries++;
        const fresh = await api.get<MeData>('/auth/me').catch(() => null);
        if (fresh?.data?.employee?.telegramChatId) {
          clearInterval(timer);
          setMe(fresh.data);
          setMsg('Telegram linked successfully!');
        }
        if (tries >= 150) clearInterval(timer);
      }, 2000);
    } catch (e) { setErr(errMsg(e)); }
    setTgLinking(false);
  };
  const handleUnlinkTelegram = async () => {
    if (!(await confirmAction({ title: 'Unlink Telegram account?', message: 'You will stop receiving Agency Care notifications on Telegram until you link it again.', confirmLabel: 'Unlink', destructive: true }))) return;
    setErr(''); setMsg('');
    try { await api.delete('/auth/unlink-telegram'); setMsg('Telegram unlinked.'); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  // ── WhatsApp ──────────────────────────────────────────────────────────────
  const [waLinking, setWaLinking] = useState(false);
  const handleLinkWhatsApp = async () => {
    setWaLinking(true); setErr(''); setMsg('');
    try {
      const r = await api.get<{ deepLink: string; configured: boolean }>('/auth/whatsapp-link-token');
      if (!r.data.configured || !r.data.deepLink) {
        setErr('WhatsApp is not configured yet on the server. Please contact an admin.');
        setWaLinking(false);
        return;
      }
      window.open(r.data.deepLink, '_blank');
      setMsg('WhatsApp opened. Send the pre-filled "LINK-..." message to finish, then come back.');
      let tries = 0;
      const timer = setInterval(async () => {
        tries++;
        const fresh = await api.get<MeData>('/auth/me').catch(() => null);
        if (fresh?.data?.employee?.whatsappNumber) {
          clearInterval(timer);
          setMe(fresh.data);
          setMsg('WhatsApp linked successfully!');
        }
        if (tries >= 150) clearInterval(timer);
      }, 2000);
    } catch (e) { setErr(errMsg(e)); }
    setWaLinking(false);
  };
  const handleUnlinkWhatsApp = async () => {
    if (!(await confirmAction({ title: 'Unlink WhatsApp account?', message: 'You will stop receiving Agency Care notifications on WhatsApp until you link it again.', confirmLabel: 'Unlink', destructive: true }))) return;
    setErr(''); setMsg('');
    try { await api.delete('/auth/unlink-whatsapp'); setMsg('WhatsApp unlinked.'); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  // ── WeChat Work ───────────────────────────────────────────────────────────
  const [wcLinking, setWcLinking] = useState(false);
  const handleLinkWeCom = async () => {
    setWcLinking(true); setErr(''); setMsg('');
    try {
      const r = await api.get<{ authUrl: string; configured: boolean }>('/auth/wecom-link-url');
      if (!r.data.configured || !r.data.authUrl) {
        setErr('WeChat Work is not configured yet on the server. Please contact an admin.');
        setWcLinking(false);
        return;
      }
      window.open(r.data.authUrl, '_blank');
      setMsg('Open this in the WeChat Work app to authorize. It links automatically once done.');
      let tries = 0;
      const timer = setInterval(async () => {
        tries++;
        const fresh = await api.get<MeData>('/auth/me').catch(() => null);
        if (fresh?.data?.employee?.wecomUserId) {
          clearInterval(timer);
          setMe(fresh.data);
          setMsg('WeChat Work linked successfully!');
        }
        if (tries >= 150) clearInterval(timer);
      }, 2000);
    } catch (e) { setErr(errMsg(e)); }
    setWcLinking(false);
  };
  const handleUnlinkWeCom = async () => {
    if (!(await confirmAction({ title: 'Unlink WeChat Work account?', message: 'You will stop receiving Agency Care notifications on WeChat Work until you link it again.', confirmLabel: 'Unlink', destructive: true }))) return;
    setErr(''); setMsg('');
    try { await api.delete('/auth/unlink-wecom'); setMsg('WeChat Work unlinked.'); load(); }
    catch (e) { setErr(errMsg(e)); }
  };

  if (loading) return <Box p={6} textAlign="center"><CircularProgress /></Box>;
  if (loadErr && !me) return <Box p={3} maxWidth={700} mx="auto"><LoadError what="your connection details" error={loadErr} onRetry={load} /></Box>;

  const isLinked = !!me?.employee?.lineUserId;
  const tgLinked = !!me?.employee?.telegramChatId;
  const waLinked = !!me?.employee?.whatsappNumber;
  const wcLinked = !!me?.employee?.wecomUserId;

  return (
    <Box p={3} maxWidth={700} mx="auto">
      <Typography variant="h5" fontWeight={700} mb={3}>Notifications &amp; Connections</Typography>

      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg('')}>{msg}</Alert>}
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* Step 1: Add LINE OA */}
      <Card sx={{ mb: 3, border: '2px solid #06C755' }}>
        <CardContent>
          <Stack direction="row" alignItems="center" spacing={2} mb={2}>
            <Box sx={{
              width: 40, height: 40, borderRadius: 2, bgcolor: '#06C755',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#fff', fontWeight: 700
            }}>1</Box>
            <Typography variant="subtitle1" fontWeight={700}>Add LINE OA as Friend</Typography>
            {isLinked && <Chip icon={<CheckCircleOutlineIcon />} label="Done" color="success" size="small" />}
          </Stack>

          <Typography variant="body2" color="text.secondary" mb={1}>
            Add the "Agency Care Bot" LINE Official Account as a friend to receive notifications
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center" mb={2}>
            <Typography variant="caption" color="text.secondary">Official Account:</Typography>
            <Chip size="small" variant="outlined" className="notranslate" translate="no" label={LINE_OA_BASIC_ID} />
          </Stack>

          <Button
            variant="contained"
            startIcon={<PersonAddIcon />}
            onClick={handleAddLineOA}
            sx={{ bgcolor: '#06C755', '&:hover': { bgcolor: '#00A846' } }}
          >
            Add LINE OA Friend
          </Button>
        </CardContent>
      </Card>

      <Divider sx={{ my: 2 }} />

      {/* Step 2: Link LINE Account */}
      <Card sx={{ border: '2px solid #0369A1' }}>
        <CardContent>
          <Stack direction="row" alignItems="center" spacing={2} mb={2}>
            <Box sx={{
              width: 40, height: 40, borderRadius: 2, bgcolor: '#0369A1',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#fff', fontWeight: 700
            }}>2</Box>
            <Typography variant="subtitle1" fontWeight={700}>Link Your LINE Account</Typography>
            {isLinked ? (
              <Chip icon={<CheckCircleOutlineIcon />} label="Linked" color="success" size="small" />
            ) : (
              <Chip icon={<ErrorOutlineIcon />} label="Not Linked" color="error" size="small" />
            )}
          </Stack>

          <Typography variant="body2" color="text.secondary" mb={2}>
            {isLinked
              ? `Linked to: ${me?.employee?.lineUserId?.slice(0, 12)}...`
              : 'Link your LINE account to receive in-app notifications'}
          </Typography>

          <Stack direction="row" spacing={1}>
            <Button
              variant={isLinked ? 'outlined' : 'contained'}
              startIcon={linking ? <CircularProgress size={16} color="inherit" /> : <LinkIcon />}
              onClick={handleLinkLine}
              disabled={linking || !me?.employee}
              sx={{
                bgcolor: isLinked ? 'transparent' : '#0369A1',
                color: '#0369A1',
                borderColor: '#0369A1',
                '&:hover': { bgcolor: isLinked ? '#f0f0f0' : '#025a96' },
              }}
            >
              {isLinked ? 'Change Account' : 'Link Account'}
            </Button>

            {isLinked && (
              <Tooltip title="Unlink LINE">
                <IconButton color="error" aria-label="Unlink LINE" onClick={handleUnlinkLine}><LinkOffIcon /></IconButton>
              </Tooltip>
            )}
          </Stack>

          {!me?.employee && (
            <Alert severity="info" sx={{ mt: 2 }} icon={false}>
              This account is not linked to an employee record — please contact Admin
            </Alert>
          )}
        </CardContent>
      </Card>

      <Divider sx={{ my: 2 }} />

      {/* Telegram */}
      <Card sx={{ border: '2px solid #229ED9' }}>
        <CardContent>
          <Stack direction="row" alignItems="center" spacing={2} mb={2}>
            <Box sx={{ width: 40, height: 40, borderRadius: 2, bgcolor: '#229ED9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700 }}>✈</Box>
            <Typography variant="subtitle1" fontWeight={700}>Telegram</Typography>
            {tgLinked
              ? <Chip icon={<CheckCircleOutlineIcon />} label="Linked" color="success" size="small" />
              : <Chip icon={<ErrorOutlineIcon />} label="Not Linked" color="default" size="small" />}
          </Stack>
          <Typography variant="body2" color="text.secondary" mb={2}>
            {tgLinked
              ? 'You will receive Agency Care notifications on Telegram.'
              : 'Link Telegram to also receive notifications there. Tapping "Link Telegram" opens the bot — press START to finish.'}
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button
              variant={tgLinked ? 'outlined' : 'contained'}
              startIcon={tgLinking ? <CircularProgress size={16} color="inherit" /> : <LinkIcon />}
              onClick={handleLinkTelegram}
              disabled={tgLinking || !me?.employee}
              sx={{ bgcolor: tgLinked ? 'transparent' : '#229ED9', color: tgLinked ? '#229ED9' : '#fff', borderColor: '#229ED9', '&:hover': { bgcolor: tgLinked ? '#eef7fb' : '#1b8ec2' } }}
            >
              {tgLinked ? 'Re-link' : 'Link Telegram'}
            </Button>
            {tgLinked && (
              <Tooltip title="Unlink Telegram"><IconButton color="error" aria-label="Unlink Telegram" onClick={handleUnlinkTelegram}><LinkOffIcon /></IconButton></Tooltip>
            )}
          </Stack>
        </CardContent>
      </Card>

      <Divider sx={{ my: 2 }} />

      {/* WhatsApp */}
      <Card sx={{ border: '2px solid #25D366' }}>
        <CardContent>
          <Stack direction="row" alignItems="center" spacing={2} mb={2}>
            <Box sx={{ width: 40, height: 40, borderRadius: 2, bgcolor: '#25D366', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700 }}>W</Box>
            <Typography variant="subtitle1" fontWeight={700}>WhatsApp</Typography>
            {waLinked
              ? <Chip icon={<CheckCircleOutlineIcon />} label="Linked" color="success" size="small" />
              : <Chip icon={<ErrorOutlineIcon />} label="Not Linked" color="default" size="small" />}
          </Stack>
          <Typography variant="body2" color="text.secondary" mb={2}>
            {waLinked
              ? 'You will receive Agency Care notifications on WhatsApp.'
              : 'Link WhatsApp to also receive notifications there. Tapping "Link WhatsApp" opens a chat with a pre-filled message — just send it.'}
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button
              variant={waLinked ? 'outlined' : 'contained'}
              startIcon={waLinking ? <CircularProgress size={16} color="inherit" /> : <LinkIcon />}
              onClick={handleLinkWhatsApp}
              disabled={waLinking || !me?.employee}
              sx={{ bgcolor: waLinked ? 'transparent' : '#25D366', color: waLinked ? '#128C4B' : '#fff', borderColor: '#25D366', '&:hover': { bgcolor: waLinked ? '#eefaf1' : '#1eb658' } }}
            >
              {waLinked ? 'Re-link' : 'Link WhatsApp'}
            </Button>
            {waLinked && (
              <Tooltip title="Unlink WhatsApp"><IconButton color="error" aria-label="Unlink WhatsApp" onClick={handleUnlinkWhatsApp}><LinkOffIcon /></IconButton></Tooltip>
            )}
          </Stack>
        </CardContent>
      </Card>

      <Divider sx={{ my: 2 }} />

      {/* WeChat Work */}
      <Card sx={{ border: '2px solid #2F90EA' }}>
        <CardContent>
          <Stack direction="row" alignItems="center" spacing={2} mb={2}>
            <Box sx={{ width: 40, height: 40, borderRadius: 2, bgcolor: '#2F90EA', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700, fontSize: 18 }}>企</Box>
            <Typography variant="subtitle1" fontWeight={700}>WeChat Work</Typography>
            {wcLinked
              ? <Chip icon={<CheckCircleOutlineIcon />} label="Linked" color="success" size="small" />
              : <Chip icon={<ErrorOutlineIcon />} label="Not Linked" color="default" size="small" />}
          </Stack>
          <Typography variant="body2" color="text.secondary" mb={2}>
            {wcLinked
              ? 'You will receive Agency Care notifications on WeChat Work.'
              : 'Link WeChat Work (企业微信) to receive notifications. The link must be opened inside the WeChat Work app to authorize.'}
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button
              variant={wcLinked ? 'outlined' : 'contained'}
              startIcon={wcLinking ? <CircularProgress size={16} color="inherit" /> : <LinkIcon />}
              onClick={handleLinkWeCom}
              disabled={wcLinking || !me?.employee}
              sx={{ bgcolor: wcLinked ? 'transparent' : '#2F90EA', color: wcLinked ? '#1e6fc0' : '#fff', borderColor: '#2F90EA', '&:hover': { bgcolor: wcLinked ? '#eef5fd' : '#2578c9' } }}
            >
              {wcLinked ? 'Re-link' : 'Connect WeChat Work'}
            </Button>
            {wcLinked && (
              <Tooltip title="Unlink WeChat Work"><IconButton color="error" aria-label="Unlink WeChat Work" onClick={handleUnlinkWeCom}><LinkOffIcon /></IconButton></Tooltip>
            )}
          </Stack>
        </CardContent>
      </Card>

      {/* Info Section */}
      <Paper sx={{ p: 2, mt: 3, bgcolor: '#f5f5f5' }}>
        <Typography variant="subtitle2" fontWeight={700} mb={1}>Connection Info</Typography>
        <Stack spacing={1}>
          <Typography variant="body2">
            <strong>Step 1:</strong> Click "Add LINE OA Friend" to add the bot on LINE
          </Typography>
          <Typography variant="body2">
            <strong>Step 2:</strong> Click "Link Account" to connect your account
          </Typography>
          <Typography variant="body2">
            <strong>Result:</strong> Once done, you will receive notifications on LINE
          </Typography>
        </Stack>
      </Paper>
    </Box>
  );
}

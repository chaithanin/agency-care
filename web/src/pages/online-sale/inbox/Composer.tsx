import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, IconButton, Menu, MenuItem, Popover, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import MicRoundedIcon from '@mui/icons-material/MicRounded';
import StopRoundedIcon from '@mui/icons-material/StopRounded';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import EmojiEmotionsOutlinedIcon from '@mui/icons-material/EmojiEmotionsOutlined';
import BadgeOutlinedIcon from '@mui/icons-material/BadgeOutlined';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import { api, errMsg } from '../../../api/client';
import { confirmAction } from '../../../components/confirm';
import { CHANNEL_NAME, VOICE_TYPES, replyNotice, type OpenChat, type Setup } from '../../../utils/inbox';
import TemplateDialog from './TemplateDialog';

type Mode = 'reply' | 'note';
const NOTE_MAX = 4000;
const ACCEPT = 'image/jpeg,image/png,application/pdf,text/plain,.doc,.docx,.xls,.xlsx,.ppt,.pptx,audio/mpeg,audio/mp4,audio/ogg,audio/aac';
const EMOJI = ['😊', '😀', '😂', '😍', '🥰', '😉', '😎', '🤔', '😅', '😢', '👍', '👌', '🙏', '👏', '🤝', '💪', '👋', '✌️', '❤️', '💙', '💚', '🎉', '🎁', '⭐', '✨', '🔥', '✅', '❌', '⏰', '📅', '📍', '📞', '📩', '📷', '🏠', '🏢', '🏖️', '🌴', '☀️', '✈️'];

// what was being written survives opening another chat, until the browser is closed
const draftKey = (chatId: string, mode: Mode) => `inbox-draft:${chatId}:${mode}`;
const readDraft = (chatId: string, mode: Mode) => { try { return sessionStorage.getItem(draftKey(chatId, mode)) ?? ''; } catch { return ''; } };
const keepDraft = (chatId: string, mode: Mode, text: string) => { try { if (text) sessionStorage.setItem(draftKey(chatId, mode), text); else sessionStorage.removeItem(draftKey(chatId, mode)); } catch { /* private window */ } };

const voiceType = () => (typeof MediaRecorder === 'undefined' ? undefined : VOICE_TYPES.find((t) => MediaRecorder.isTypeSupported(t)));
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

interface Recording { recorder: MediaRecorder; keep: boolean }
const end = (r: Recording | null, keep: boolean) => { if (r && r.recorder.state !== 'inactive') { r.keep = keep; r.recorder.stop(); } };

/** A voice note: press to record, press to stop, listen, then send it like a file. */
function useVoice(onDone: (file: File) => void, onError: (why: string) => void) {
  const [seconds, setSeconds] = useState<number | null>(null);
  const rec = useRef<Recording | null>(null);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; end(rec.current, false); }; }, []);
  useEffect(() => {
    if (seconds === null) return undefined;
    const t = window.setTimeout(() => setSeconds((s) => (s === null ? null : s + 1)), 1000);
    return () => window.clearTimeout(t);
  }, [seconds]);
  const start = async () => {
    const type = voiceType();
    if (!type) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (gone.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      const recorder = new MediaRecorder(stream, { mimeType: type });
      const parts: Blob[] = [];
      const mine = { recorder, keep: true };
      recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        rec.current = null;
        if (gone.current) return;
        setSeconds(null);
        const mime = type.split(';')[0];
        if (mine.keep && parts.length) onDone(new File(parts, mime === 'audio/ogg' ? 'voice-note.ogg' : 'voice-note.m4a', { type: mime }));
      };
      rec.current = mine;
      recorder.start();
      setSeconds(0);
    } catch { onError('The microphone could not be used. Allow it for this site in the browser, then try again.'); }
  };
  return { seconds, start, stop: (keep: boolean) => end(rec.current, keep) };
}

export default function Composer({ open, setup, onSent }: { open: OpenChat; setup: Setup; onSent: () => void }) {
  const { chat, reply } = open;
  const [mode, setMode] = useState<Mode>('reply');
  const [text, setText] = useState(() => readDraft(chat.id, 'reply'));
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState<'' | 'send' | 'draft'>('');
  const [error, setError] = useState('');
  const [templates, setTemplates] = useState(false);
  const [emojiAt, setEmojiAt] = useState<HTMLElement | null>(null);
  const [namesAt, setNamesAt] = useState<HTMLElement | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const voice = useVoice((f) => { setFile(f); setError(''); }, setError);
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

  const note = mode === 'note';
  const closed = !note && !reply.can;
  const max = note ? NOTE_MAX : file ? 1024 : reply.max;
  const channel = CHANNEL_NAME[chat.channel];

  useEffect(() => {
    if (!file || !/^(image|audio)\//.test(file.type)) { setPreview(''); return undefined; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const write = (v: string) => { setText(v); keepDraft(chat.id, mode, v); };
  const change = (m: Mode) => { setMode(m); setText(readDraft(chat.id, m)); setError(''); if (m === 'note') voice.stop(false); box.current?.focus(); };
  const insert = (words: string) => {
    const at = box.current?.selectionStart ?? text.length;
    const to = box.current?.selectionEnd ?? at;
    write(text.slice(0, at) + words + text.slice(to));
    window.setTimeout(() => { box.current?.focus(); box.current?.setSelectionRange(at + words.length, at + words.length); });
  };

  const withFile = !note && !!file;
  const canSend = !busy && !closed && voice.seconds === null && text.length <= max && (withFile || !!text.trim());
  const send = async () => {
    if (!canSend) return;
    setBusy('send'); setError('');
    const base = `/online-sale/inbox/conversations/${chat.id}`;
    try {
      if (withFile) {
        const body = new FormData();
        body.append('file', file!);
        // WhatsApp shows no words under a voice note, so they would be lost
        if (text.trim() && !file!.type.startsWith('audio/')) body.append('caption', text.trim());
        await api.post(`${base}/files`, body);
        setFile(null);
        if (!file!.type.startsWith('audio/')) write('');
      } else {
        await api.post(`${base}/${note ? 'notes' : 'reply'}`, { text });
        write('');
      }
      onSent();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(''); box.current?.focus(); }
  };

  const draft = async () => {
    if (text.trim() && !(await confirmAction({ title: 'Replace what you wrote?', message: 'The draft takes the place of the words in the box.', confirmLabel: 'Replace' }))) return;
    setBusy('draft'); setError('');
    try { write((await api.post<{ text: string }>(`/online-sale/inbox/conversations/${chat.id}/draft`)).data.text); } catch (e) { setError(errMsg(e)); } finally { setBusy(''); box.current?.focus(); }
  };

  const notice = note ? null : replyNotice(reply, chat.channel);
  const first = chat.name.startsWith('+') ? '' : chat.name;
  const canRecord = !!voiceType();

  return (
    <Box sx={{ borderTop: '1px solid', borderColor: 'divider', p: 1.25 }}>
      {notice && (
        <Alert severity="warning" sx={{ mb: 1, alignItems: 'center' }} action={reply.templates ? <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap' }} onClick={() => setTemplates(true)}>Send a template</Button> : undefined}>{notice}</Alert>
      )}
      {error && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError('')}>{error}</Alert>}
      {withFile && (
        <Stack direction="row" alignItems="center" gap={1} mb={1} flexWrap="wrap">
          {preview && file!.type.startsWith('image/') && <Box component="img" src={preview} alt="" sx={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 1 }} />}
          {preview && file!.type.startsWith('audio/') && <Box component="audio" src={preview} controls sx={{ height: 36, maxWidth: '100%' }} aria-label="Listen before sending" />}
          <Chip label={`${file!.name}, ${size(file!.size)}`} onDelete={busy ? undefined : () => setFile(null)} sx={{ maxWidth: '100%' }} />
          {file!.type.startsWith('audio/') && !!text.trim() && <Typography variant="caption" color="text.secondary">A voice note goes without words. What you wrote stays in the box.</Typography>}
        </Stack>
      )}
      <Box sx={note ? { '& .MuiInputBase-root.MuiOutlinedInput-root': { bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(255,193,7,0.16)' : '#FFF4CC') } } : undefined}>
        <TextField fullWidth multiline minRows={2} maxRows={8} size="small" value={text} disabled={closed} inputRef={box} onChange={(e) => write(e.target.value)}
          placeholder={note ? 'Write a note. Only our team sees it' : closed ? `Replies on ${channel} are closed` : withFile ? 'Add words to the file, if you want' : `Reply on ${channel}`}
          inputProps={{ 'aria-label': note ? 'Note for the team' : `Reply on ${channel}` }}
          onKeyDown={(e) => {
            // on a phone Enter is the only way to start a new line
            if (e.key !== 'Enter' || e.shiftKey || touch || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void send();
          }}
          error={text.length > max} helperText={text.length > max * 0.8 ? `${text.length.toLocaleString('en-US')} of ${max.toLocaleString('en-US')} characters` : undefined} />
      </Box>
      <Stack direction="row" alignItems="center" gap={0.25} mt={1} flexWrap="wrap">
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && change(v)} disabled={!!busy} aria-label="Reply or note" sx={{ mr: 0.5, '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, py: 0.5, px: 1.25 } }}>
          <ToggleButton value="reply">Reply</ToggleButton>
          <ToggleButton value="note">Note</ToggleButton>
        </ToggleButtonGroup>
        {voice.seconds !== null ? (
          <Stack direction="row" alignItems="center" gap={1} role="status">
            <Typography variant="body2" color="error" fontWeight={700}>Recording {Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, '0')}</Typography>
            <Button size="small" variant="contained" color="error" startIcon={<StopRoundedIcon />} onClick={() => voice.stop(true)}>Stop</Button>
            <Button size="small" onClick={() => voice.stop(false)}>Cancel</Button>
          </Stack>
        ) : (
          <>
            {!note && reply.files && (
              <>
                <input ref={picker} type="file" hidden accept={ACCEPT} onChange={(e) => { const f = e.target.files?.[0]; if (f) { setFile(f); setError(''); } e.target.value = ''; }} />
                <Tooltip title="Attach a file"><span><IconButton size="small" disabled={closed} aria-label="Attach a file" onClick={() => picker.current?.click()}><AttachFileRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
                <Tooltip title={canRecord ? 'Record a voice note' : 'This browser cannot record a voice note that WhatsApp plays'}>
                  <span><IconButton size="small" disabled={closed || !canRecord} aria-label="Record a voice note" onClick={voice.start}><MicRoundedIcon fontSize="small" /></IconButton></span>
                </Tooltip>
              </>
            )}
            {!note && reply.templates && <Tooltip title="Send a template"><IconButton size="small" aria-label="Send a template" onClick={() => setTemplates(true)}><ArticleOutlinedIcon fontSize="small" /></IconButton></Tooltip>}
            <Tooltip title="Emoji"><span><IconButton size="small" disabled={closed} aria-label="Emoji" onClick={(e) => setEmojiAt(e.currentTarget)}><EmojiEmotionsOutlinedIcon fontSize="small" /></IconButton></span></Tooltip>
            <Tooltip title="Insert a name"><span><IconButton size="small" disabled={closed} aria-label="Insert a name" onClick={(e) => setNamesAt(e.currentTarget)}><BadgeOutlinedIcon fontSize="small" /></IconButton></span></Tooltip>
            {!note && setup.ai && <Button size="small" startIcon={<AutoAwesomeRoundedIcon />} disabled={closed || !!busy} onClick={draft} sx={{ textTransform: 'none' }}>{busy === 'draft' ? 'Writing…' : 'Draft with AI'}</Button>}
          </>
        )}
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" endIcon={note ? undefined : <SendRoundedIcon />} disabled={!canSend} onClick={send}>{busy === 'send' ? (note ? 'Saving…' : 'Sending…') : note ? 'Add note' : 'Send'}</Button>
      </Stack>

      <Popover open={!!emojiAt} anchorEl={emojiAt} onClose={() => setEmojiAt(null)} anchorOrigin={{ vertical: 'top', horizontal: 'left' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(8, 38px)', p: 1 }}>
          {EMOJI.map((x) => <IconButton key={x} aria-label={x} sx={{ width: 38, height: 38, fontSize: 20, color: 'text.primary' }} onClick={() => { setEmojiAt(null); insert(x); }}>{x}</IconButton>)}
        </Box>
      </Popover>
      <Menu open={!!namesAt} anchorEl={namesAt} onClose={() => setNamesAt(null)}>
        <MenuItem disabled={!first} onClick={() => { setNamesAt(null); insert(first); }}>{first ? `Their name: ${first}` : 'Their name is not known yet'}</MenuItem>
        <MenuItem disabled={!setup.me.name} onClick={() => { setNamesAt(null); insert(setup.me.name ?? ''); }}>My name: {setup.me.name ?? 'not set'}</MenuItem>
      </Menu>
      {templates && <TemplateDialog chatId={chat.id} name={chat.name} onClose={() => setTemplates(false)} onSent={onSent} />}
    </Box>
  );
}

import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Divider, FormControlLabel, Stack, Switch, Tooltip, Typography,
} from '@mui/material';
import SyncRoundedIcon from '@mui/icons-material/SyncRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import { api, errMsg } from '../api/client';
import AuthImg from '../components/AuthImg';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDateTime } from '../utils/format';

type Audience = 'staff' | 'agency' | 'default';

interface MenuStatus {
  audience: Audience;
  name: string;
  chatBarText: string;
  size: { width: number; height: number };
  grid: { cols: number; rows: number };
  buttons: { label: string; kind: 'uri' | 'postback'; target: string; bounds: { x: number; y: number; width: number; height: number } }[];
  image: { exists: boolean; bytes: number; width: number; height: number; problems: string[] };
  published: { richMenuId: string; publishedAt: string; upToDate: boolean } | null;
  eligibleUsers: number | null;
  linkedUsers: number | null;
  problems: string[];
}
interface BadRecord { kind: string; name: string; value: string }
interface Status { configured: boolean; appUrl: string; menus: MenuStatus[]; badRecords?: BadRecord[]; badRecordCount?: number }

const AUDIENCE_COPY: Record<Audience, { title: string; who: string }> = {
  staff: { title: 'Staff', who: 'Employees who linked LINE in Agency Care. Buttons open the app.' },
  agency: { title: 'Agency partners', who: 'Agencies linked with their AG- code. Buttons are answered by the bot inside LINE — agencies have no app login.' },
  default: { title: 'Everyone else', who: 'The OA-wide default: new followers and anyone not linked yet. Shows how to link.' },
};

export default function LineRichMenuPage() {
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showAreas, setShowAreas] = useState(true);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api.get<Status>('/line-rich-menu');
      setData(r.data);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const publish = async (m: MenuStatus) => {
    const copy = AUDIENCE_COPY[m.audience];
    const again = !!m.published;
    const ok = await confirmAction({
      title: `${again ? 'Republish' : 'Publish'} the ${copy.title.toLowerCase()} menu?`,
      message: m.audience === 'default'
        ? 'It becomes the default menu for every follower who is not linked. The change shows in LINE within about a minute.'
        : `Everyone in this group (${m.eligibleUsers ?? 0}) is moved onto it. ${again ? 'The previous version is deleted after they move.' : ''}`.trim(),
      confirmLabel: again ? 'Republish' : 'Publish',
    });
    if (!ok) return;
    setBusy(`publish:${m.audience}`);
    try {
      const r = await api.post<{ sync: { linked: number; unlinked: number } | null }>(`/line-rich-menu/${m.audience}/publish`);
      const s = r.data.sync;
      toast.success(`${copy.title} menu is live${s ? ` — ${s.linked} user(s) moved onto it` : ''}`);
      await load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (m: MenuStatus) => {
    const copy = AUDIENCE_COPY[m.audience];
    const ok = await confirmAction({
      title: `Remove the ${copy.title.toLowerCase()} menu?`,
      message: m.audience === 'default'
        ? 'Followers who are not linked will see no menu until you publish again.'
        : 'People in this group fall back to the default menu.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    setBusy(`remove:${m.audience}`);
    try {
      await api.delete(`/line-rich-menu/${m.audience}`);
      toast.success(`${copy.title} menu removed`);
      await load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const sync = async () => {
    setBusy('sync');
    try {
      const r = await api.post<{ linked?: number; unlinked?: number; skipped?: string }>('/line-rich-menu/sync');
      if (r.data.skipped) toast.info('A sync is already running');
      else toast.success(`Synced — ${r.data.linked ?? 0} linked, ${r.data.unlinked ?? 0} moved back to the default menu`);
      await load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box sx={{ maxWidth: 1180, mx: 'auto' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-end' }} sx={{ mb: 2.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h5" fontWeight={800}>LINE Rich Menu</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 680 }}>
            The menu under the chat in our LINE Official Account. Each group sees its own menu, and people switch automatically
            when they link or unlink — within a minute in the app or by code, and at the latest every 30 minutes otherwise.
          </Typography>
        </Box>
        <Button variant="outlined" startIcon={<SyncRoundedIcon />} onClick={sync} disabled={!data || busy !== null}>
          {busy === 'sync' ? 'Syncing…' : 'Sync users now'}
        </Button>
      </Stack>

      {error && <LoadError what="rich menus" error={error} onRetry={load} />}
      {!data && !error && <CardSkeleton count={3} height={360} />}

      {data && !data.configured && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          This server has no LINE channel access token, so menus can be previewed but not published.
        </Alert>
      )}

      {/* records LINE will never accept — they are skipped, so everyone else still gets their menu */}
      {data && !!data.badRecordCount && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <Typography variant="body2" fontWeight={700} gutterBottom>
            {data.badRecordCount} record{data.badRecordCount === 1 ? '' : 's'} have a LINE ID that LINE cannot accept — they are skipped
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            A LINE ID looks like <code>U</code> followed by 32 characters. These were typed in or left blank, so these people won't get a menu until they link LINE themselves from their profile.
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {(data.badRecords ?? []).map((r, i) => (
              <li key={i}>
                <Typography variant="body2">
                  {r.kind}: <b>{r.name}</b> — {r.value ? <code>{r.value}</code> : 'empty'}
                </Typography>
              </li>
            ))}
          </Box>
        </Alert>
      )}

      {data && (
        <>
          <FormControlLabel
            control={<Switch checked={showAreas} onChange={(e) => setShowAreas(e.target.checked)} />}
            label="Show tap areas on previews"
            sx={{ mb: 1 }}
          />
          <Stack spacing={2.5}>
            {data.menus.map((m) => (
              <MenuCard
                key={m.audience}
                m={m}
                appUrl={data.appUrl}
                showAreas={showAreas}
                canPublish={data.configured}
                busy={busy}
                onPublish={() => publish(m)}
                onRemove={() => remove(m)}
              />
            ))}
          </Stack>
        </>
      )}
    </Box>
  );
}

function MenuCard({ m, appUrl, showAreas, canPublish, busy, onPublish, onRemove }: {
  m: MenuStatus; appUrl: string; showAreas: boolean; canPublish: boolean; busy: string | null;
  onPublish: () => void; onRemove: () => void;
}) {
  const copy = AUDIENCE_COPY[m.audience];
  const problems = [...m.problems, ...m.image.problems];
  const state = !m.published
    ? { label: 'Not published', color: 'default' as const }
    : m.published.upToDate
      ? { label: 'Live', color: 'success' as const }
      : { label: 'Live · image changed since publish', color: 'warning' as const };

  return (
    <Card variant="outlined" sx={{ borderRadius: 3 }}>
      <CardContent sx={{ p: { xs: 2, md: 3 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
          {/* preview, drawn at the real aspect ratio with the tap areas on top */}
          <Box sx={{ flex: '1 1 58%', minWidth: 0 }}>
            <Box
              sx={{
                position: 'relative', width: '100%', aspectRatio: `${m.size.width} / ${m.size.height}`,
                borderRadius: 2, overflow: 'hidden', bgcolor: '#0A0F1F', border: 1, borderColor: 'divider',
                '& img': { width: '100%', height: '100%', display: 'block', objectFit: 'cover' },
              }}
            >
              {m.image.exists
                ? <AuthImg path={`/line-rich-menu/${m.audience}/image`} alt={`${copy.title} rich menu preview`} />
                : <Stack alignItems="center" justifyContent="center" sx={{ height: '100%', color: 'grey.500' }}><Typography variant="body2">Image file missing</Typography></Stack>}
              {showAreas && m.buttons.map((b, i) => (
                <Tooltip key={i} title={`${b.label} → ${b.kind === 'uri' ? b.target : `replies in LINE (“${b.target}”)`}`}>
                  <Box
                    aria-hidden
                    sx={{
                      position: 'absolute',
                      left: `${(b.bounds.x / m.size.width) * 100}%`, top: `${(b.bounds.y / m.size.height) * 100}%`,
                      width: `${(b.bounds.width / m.size.width) * 100}%`, height: `${(b.bounds.height / m.size.height) * 100}%`,
                      outline: '2px dashed rgba(255,255,255,0.55)', outlineOffset: -6,
                    }}
                  >
                    <Box sx={{ position: 'absolute', top: 10, left: 10, minWidth: 22, height: 22, px: 0.5, borderRadius: 11, bgcolor: 'rgba(255,255,255,0.9)', color: '#0A0F1F', fontSize: 12, fontWeight: 800, display: 'grid', placeItems: 'center' }}>
                      {i + 1}
                    </Box>
                  </Box>
                </Tooltip>
              ))}
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1, color: 'text.secondary' }}>
              <ChatBubbleOutlineRoundedIcon sx={{ fontSize: 16 }} />
              <Typography variant="caption">
                Chat bar: “{m.chatBarText}” · {m.size.width}×{m.size.height} · {m.image.exists ? `${Math.round(m.image.bytes / 1024)} KB` : 'no image'}
              </Typography>
            </Stack>
          </Box>

          {/* who, what each button does, and the publish controls */}
          <Stack sx={{ flex: '1 1 42%', minWidth: 0 }} spacing={1.5}>
            <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
              <Typography variant="h6" fontWeight={800}>{copy.title}</Typography>
              <Chip size="small" color={state.color} label={state.label} />
            </Stack>
            <Typography variant="body2" color="text.secondary">{copy.who}</Typography>

            {m.audience !== 'default' && (
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                <b>{m.linkedUsers ?? 0}</b> on this menu · <b>{m.eligibleUsers ?? 0}</b> in this group
              </Typography>
            )}
            {m.published && (
              <Typography variant="caption" color="text.secondary">Published {formatDateTime(m.published.publishedAt)}</Typography>
            )}

            <Divider />
            <Box component="ol" sx={{ m: 0, pl: 2.5, '& li': { mb: 0.75 } }}>
              {m.buttons.map((b, i) => (
                <li key={i}>
                  <Typography variant="body2" fontWeight={700} component="span">{b.label}</Typography>
                  <Typography variant="body2" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                    {b.kind === 'uri'
                      ? <>Opens <Box component="a" href={`${appUrl}${b.target}`} target="_blank" rel="noreferrer" sx={{ color: 'primary.main' }}>{b.target}<OpenInNewRoundedIcon sx={{ fontSize: 12, ml: 0.25, verticalAlign: 'middle' }} /></Box> in the phone's browser</>
                      : <>Bot replies in LINE (user sends “{b.target}”)</>}
                  </Typography>
                </li>
              ))}
            </Box>

            {problems.length > 0 && <Alert severity="error">{problems.join(' · ')}</Alert>}

            <Stack direction="row" spacing={1} sx={{ pt: 0.5 }}>
              <Button
                variant="contained"
                startIcon={<PublishRoundedIcon />}
                onClick={onPublish}
                disabled={!canPublish || problems.length > 0 || busy !== null}
              >
                {busy === `publish:${m.audience}` ? 'Publishing…' : m.published ? 'Republish' : 'Publish'}
              </Button>
              {m.published && (
                <Button color="error" startIcon={<DeleteOutlineRoundedIcon />} onClick={onRemove} disabled={busy !== null}>
                  {busy === `remove:${m.audience}` ? 'Removing…' : 'Remove'}
                </Button>
              )}
            </Stack>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}

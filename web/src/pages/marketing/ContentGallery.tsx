import { Box, ButtonBase, Stack, Typography } from '@mui/material';
import PlayCircleRoundedIcon from '@mui/icons-material/PlayCircleRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import { usePageState } from '../../hooks/usePageState';
import { cardMedia, type CardFile } from './contentPlanner';
import { FileViewer, Picture } from './ContentFiles';

/**
 * The visuals of a Content item, seen as pictures inside the item (owner, 2027-01-02, on "Photos and
 * design files": "show here any photos or visual attachments - we are creative, we need to view and
 * see the content"). The list under it kept only each file's name.
 *
 * Every photo is a tile, the cover first, as on its Board card; a video or a PDF is a tile with its
 * mark and name. Pressing one opens it full size in the planner's viewer, where next / previous go
 * through all of them. Opening it is a step: Back closes it (a phone's Back too). Other files stay in
 * the list below, where they are added and removed. Photos are fetched with the reader's own token
 * when they come on screen, never through a public link.
 */
export default function ContentGallery({ itemId, title, files }: { itemId: string; title: string; files: CardFile[] }) {
  const m = cardMedia(files);
  const shown = m.order.filter((f) => f.kind !== 'file');
  const [viewAt, setViewAt] = usePageState<{ id: string; at: number } | null>('content.itemGallery', null, { step: true });
  if (!shown.length) return null;
  return (
    <Box>
      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))' } }}>
        {shown.map((f) => (
          <ButtonBase key={f.id} onClick={() => setViewAt({ id: itemId, at: m.at(f) })} aria-label={`See ${f.name} full size`}
            sx={{ display: 'block', position: 'relative', pt: '100%', borderRadius: 2, overflow: 'hidden', border: 1, borderColor: 'divider', bgcolor: 'action.hover' }}>
            <Box sx={{ position: 'absolute', inset: 0 }}>
              {f.kind === 'image' ? <Picture id={f.id} alt={f.name} /> : (
                <Stack alignItems="center" justifyContent="center" spacing={0.5} sx={{ height: '100%', px: 1, color: 'text.secondary' }}>
                  {f.kind === 'video' ? <PlayCircleRoundedIcon sx={{ fontSize: 40 }} /> : <PictureAsPdfRoundedIcon sx={{ fontSize: 40, color: '#D32F2F' }} />}
                  <Typography variant="caption" noWrap sx={{ maxWidth: '100%' }}>{f.name}</Typography>
                </Stack>
              )}
            </Box>
          </ButtonBase>
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>Tap one to see it full size.</Typography>
      {viewAt && viewAt.id === itemId && (
        <FileViewer key={itemId} title={title} files={m.order} start={viewAt.at} onClose={() => setViewAt(null)} />
      )}
    </Box>
  );
}

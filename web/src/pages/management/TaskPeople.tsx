import { Box, Button, ButtonBase, Paper, Stack, Typography } from '@mui/material';
import { usePageState } from '../../hooks/usePageState';
import { LATE_TEXT } from './mgmt';
import { personColor } from './personColor';
import { Face } from './TaskCard';

export interface BoardPerson { id: string; name: string; photoUrl: string | null; total: number; late: number }

const FEW = 12;

/**
 * The people of the tasks on screen: face, name, their colour on the calendar, how many tasks and how
 * many of those late. Pressing one shows only theirs; pressing more adds them. The same on the list,
 * the calendar and the pipeline, and kept in the address as `people`.
 */
export default function TaskPeople({ people, picked, onPick }: {
  people: BoardPerson[]; picked: string[]; onPick: (ids: string[]) => void;
}) {
  const [all, setAll] = usePageState('taskPeople.all', false);
  if (!people.length) return null;
  // somebody picked stays in sight, so they can be taken off again
  const shown = all ? people : people.filter((p, i) => i < FEW || picked.includes(p.id));
  return (
    <Paper sx={{ p: 1.5, mb: 2, borderRadius: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
        <Typography component="h2" sx={{ fontSize: 17, fontWeight: 800 }}>People</Typography>
        <Typography variant="body2" color="text.secondary">{picked.length ? `Showing ${picked.length} of ${people.length}` : 'Press a face to see only their tasks'}</Typography>
        {picked.length > 0 && <Button size="small" onClick={() => onPick([])} sx={{ textTransform: 'none', fontWeight: 700 }}>Show everybody</Button>}
      </Stack>
      {/* one row to swipe on a phone */}
      <Stack direction="row" spacing={1} useFlexGap role="group" aria-label="Show the tasks of"
        sx={{ flexWrap: { xs: 'nowrap', sm: 'wrap' }, overflowX: { xs: 'auto', sm: 'visible' }, p: { xs: 0.5, sm: 0 }, '& > *': { flexShrink: 0 } }}>
        {shown.map((p) => {
          const on = picked.includes(p.id);
          const color = personColor(p.id);
          return (
            <ButtonBase key={p.id} aria-pressed={on} onClick={() => onPick(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])}
              aria-label={`${p.name}: ${p.total} task${p.total === 1 ? '' : 's'}${p.late ? `, ${p.late} delayed` : ''}`}
              sx={{
                display: 'flex', alignItems: 'center', gap: 1, pl: 0.5, pr: 1.5, py: 0.5, minHeight: 48, borderRadius: 6, border: '2px solid', borderColor: color, textAlign: 'left',
                ...(on ? { bgcolor: color, color: '#fff' } : { bgcolor: 'background.paper' }),
                '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main', outlineOffset: 2 },
              }}>
              <Face name={p.name} photoUrl={p.photoUrl} size={36} ring={color} />
              <Box>
                <Typography sx={{ fontSize: 15, fontWeight: 700, lineHeight: 1.2 }}>{p.name}</Typography>
                <Typography sx={{ fontSize: 14, lineHeight: 1.2 }}>
                  {p.total} task{p.total === 1 ? '' : 's'}
                  {p.late > 0 && <Box component="span" sx={{ fontWeight: 800, color: on ? 'inherit' : LATE_TEXT }}> · {p.late} delayed</Box>}
                </Typography>
              </Box>
            </ButtonBase>
          );
        })}
        {people.length > FEW && (
          <Button onClick={() => setAll((v) => !v)} sx={{ textTransform: 'none', fontWeight: 700, fontSize: 15 }}>{all ? 'Show fewer people' : `Show all ${people.length} people`}</Button>
        )}
      </Stack>
    </Paper>
  );
}

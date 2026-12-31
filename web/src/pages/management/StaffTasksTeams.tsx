import { Box, Paper, Typography } from '@mui/material';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import { motionProps } from '../../components/ui/chartMotion';
import { BIG } from './mgmt';
import NameTick from '../../components/NameTick';

export interface TeamTasks { teamId: string | null; name: string; people: number; total: number; pending: number; overdue: number; completed: number }

const COLOUR = { completed: '#16A34A', pending: '#EA580C', overdue: '#DC2626' };

/**
 * The teams' tasks for the same days, one bar each (owner, 2026-12-15, #30: "team graphs"). A team is
 * its people's `Employee.teamId`; a task shared inside one team is one task of that team. Overdue is
 * part of pending, so the bar is completed + on-time pending + overdue and adds up to the total.
 */
export default function StaffTasksTeams({ teams, days }: { teams: TeamTasks[]; days: string }) {
  const rows = teams.filter((t) => t.total > 0).map((t) => ({
    name: t.name, completed: t.completed, waiting: Math.max(0, t.pending - t.overdue), overdue: t.overdue, total: t.total,
  }));
  if (rows.length === 0) return null;
  const height = Math.max(160, rows.length * 44 + 70);
  return (
    <Paper sx={{ p: 2.5, borderRadius: 2 }}>
      <Typography component="h2" sx={{ fontSize: BIG.sub, fontWeight: 800 }}>By team</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{days}. A task two people of one team share counts once for the team.</Typography>
      <Box sx={{ height }} role="img" aria-label={`Tasks by team: ${rows.map((r) => `${r.name} ${r.total} (${r.completed} completed, ${r.overdue} overdue)`).join('; ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 24, bottom: 0, left: 8 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12 }} />
            <YAxis type="category" dataKey="name" width={150} interval={0} tick={(t) => <NameTick {...t} fontSize={13} />} />
            <RTooltip />
            <Legend />
            <Bar {...motionProps(0)} dataKey="completed" name="Completed" stackId="t" fill={COLOUR.completed} />
            <Bar {...motionProps(1)} dataKey="waiting" name="Pending, not late" stackId="t" fill={COLOUR.pending} />
            <Bar {...motionProps(2)} dataKey="overdue" name="Overdue" stackId="t" fill={COLOUR.overdue} radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </Box>
    </Paper>
  );
}

import { useEffect, useState } from 'react';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import { api } from '../../api/client';
import BulkBar, { type BulkAction } from '../BulkBar';
import { useAuth } from '../../auth/AuthContext';
import { managesAssignments } from '../../auth/assignmentAccess';
import { mayBulkPlan } from '../../utils/agencyBulk';
import BulkPlansDialog, { type BulkAgency, type EmpOpt } from './BulkPlansDialog';
import BulkAssignDialog from './BulkAssignDialog';

/**
 * What can be done with the agencies ticked on any agency list (owner, 15 Dec #8: "from every
 * agency tab, not just All Agencies"): create visit / call / text plans, through the one Create
 * Visit Plans dialog; and, for managers and administrators, assign them a seller through the one
 * bulk assignment there is - whose confirmation says plainly that the customers move too.
 */
export default function AgencyBulkActions({ selected, onClear, onRemove, onDone, employees }: {
  /** The ticked agencies, in the order the list shows them. */
  selected: BulkAgency[];
  onClear: () => void;
  onRemove?: (id: string) => void;
  /** After plans were created or a seller assigned: the selection is cleared; reload if the list shows it. */
  onDone?: () => void;
  /** The page's own `/employees/options`, when it already has it; otherwise read on first use. */
  employees?: EmpOpt[];
}) {
  const { user } = useAuth();
  const plan = mayBulkPlan(user);
  const assign = managesAssignments(user);
  const [plansOpen, setPlansOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [people, setPeople] = useState<EmpOpt[] | null>(employees ?? null);
  useEffect(() => { if (employees) setPeople(employees); }, [employees]);
  useEffect(() => {
    if (!plansOpen || people !== null) return;
    api.get<EmpOpt[]>('/employees/options').then((r) => setPeople(r.data ?? [])).catch(() => setPeople([]));
  }, [plansOpen, people]);

  if (!plan && !assign) return null;
  const done = () => { setPlansOpen(false); setAssignOpen(false); onClear(); onDone?.(); };
  const actions: BulkAction[] = [
    ...(plan ? [{ label: 'Create plans', icon: <CalendarMonthIcon />, onClick: () => setPlansOpen(true) }] : []),
    ...(assign ? [{ label: 'Assign seller', icon: <PersonAddIcon />, onClick: () => setAssignOpen(true), color: 'inherit' as const }] : []),
  ];

  return (
    <>
      <BulkBar count={selected.length} onClear={onClear} actions={actions} />
      {plan && (
        <BulkPlansDialog open={plansOpen} agencies={selected} employees={people ?? []} onRemove={onRemove}
          onClose={() => setPlansOpen(false)} onCreated={done} />
      )}
      {assign && (
        <BulkAssignDialog open={assignOpen} agencies={selected} onRemove={onRemove}
          onClose={() => setAssignOpen(false)} onAssigned={done} />
      )}
    </>
  );
}

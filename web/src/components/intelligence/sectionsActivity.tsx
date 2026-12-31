import { useMemo, useState } from 'react';
import { Alert, Box, Button, Typography, useTheme } from '@mui/material';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import AddTaskDialog from '../AddTaskDialog';
import { Section, Grid, num } from '../reportBlocks';
import { presetRange } from '../dateRangePresets';
import { usePageState } from '../../hooks/usePageState';
import {
  AGENCY_CLASS_LABEL, CHANNEL_LABEL, CUSTOMER_STATUS_LABEL, JOURNEY_LABEL, TASK_STATES, TASK_STATE_LABEL,
  type AgencyClass, type Bar, type Channel, type CustomerStatus, type TaskState,
} from '../../api/intelligence';
import {
  AttentionList, HeadRow, HeadTile, Measure, Panel, RankBars, Split, drillOf, moneyShort, statDrill, useIntel,
} from './IntelBlocks';
import { Columns, JourneyFunnel, ShareDonut } from './IntelCharts';
import { RecordsView } from './IntelRecords';
import { CHANNEL_COLOR, SERIES, amountOf, dayLabel, extraOf, narrowBy, pct, share } from './intelModel';
import { SalesByMonth } from './sectionsBusiness';

/**
 * Overview, Communication, Visits, Customers, Customer Journey and Tasks. Every number opens its
 * records: a tile or a figure its own figure, a bar the same figure narrowed by the bar (a
 * salesperson, an agency, a project, a day).
 */

/** An agency-class bar's class (`agencies.classes` is `Bar & { cls }`). */
const clsOf = (b: Bar) => ((b as Bar & { cls?: AgencyClass }).cls ?? b.key) as AgencyClass;

export function OverviewSection() {
  const { data, open } = useIntel();
  const theme = useTheme();
  const h = data.headline;
  const p = theme.palette;
  return (
    <>
      <HeadRow min={168}>
        <HeadTile label="Agencies contacted" value={num(h.agenciesContacted.value)} count={h.agenciesContacted.value} color={p.primary.main}
          sub="a call, a text or a visit" drill={statDrill(h.agenciesContacted, 'Agencies contacted')} />
        <HeadTile label="Communications" value={num(h.communications.value)} count={h.communications.value} color="#7C3AED"
          sub={`${num(h.calls.value)} calls · ${num(h.texts.value)} texts`} drill={statDrill(h.communications, 'Communications')} />
        <HeadTile label="Visits to agencies" value={num(h.visits.value)} count={h.visits.value} color={p.primary.main}
          drill={statDrill(h.visits, 'Our team visited agencies')} />
        <HeadTile label="Agencies visited our showroom" value={num(h.visitedUs.value)} count={h.visitedUs.value} color={p.info.main}
          drill={statDrill(h.visitedUs, 'Agencies visited our office / showroom')} />
        <HeadTile label="Customers from agencies" value={num(h.customers.value)} count={h.customers.value} color={p.success.main}
          sub={`${num(h.enquiries.value)} enquiries in all`} drill={statDrill(h.customers, 'Customers introduced by agencies')} />
        <HeadTile label="Reservations" value={num(h.reservations.value)} count={h.reservations.value} color={SERIES[0]}
          sub={moneyShort(h.reservations.amount)} drill={statDrill(h.reservations, 'Reservations on the board')} />
        <HeadTile label="Holdings" value={num(h.holdings.value)} count={h.holdings.value} color={p.warning.main}
          sub={moneyShort(h.holdings.amount)} drill={statDrill(h.holdings, 'Holdings on the board')} />
        <HeadTile label="Units sold" value={num(h.sales.value)} count={h.sales.value} color={p.success.main}
          sub={h.mango.connected ? `${moneyShort(h.sales.amount)} · ${num(h.sales.mangoUnits)} in Mango · ${num(h.sales.dealUnits)} deal board only` : `${moneyShort(h.sales.amount)} · Mango is not connected`}
          drill={statDrill(h.sales, 'Units sold')} />
        <HeadTile label="Conversion" value={pct(h.conversion.rate)} count={h.conversion.bought} color={p.success.main}
          sub={`${num(h.conversion.bought)} of ${num(h.conversion.customers)} registered bought`}
          drill={drillOf('enquiries', 'Customers registered who bought', null, { customerStatus: 'customer' })} />
        <HeadTile label="Overdue tasks" value={num(h.tasks.overdue.value)} count={h.tasks.overdue.value} color={p.error.main}
          sub={`${num(h.tasks.pending.value)} pending · ${num(h.tasks.in_progress.value)} in progress`} drill={statDrill(h.tasks.overdue, 'Overdue tasks')} />
      </HeadRow>

      <Section title="Top performers" hint="The agencies that sold the most units for these filters, and how the agencies fall into their classes.">
        <Split cols="2fr 1fr">
          <Panel title="Agencies by units sold" hint="Mango's rooms and the won deals Mango does not have. Press a bar for its sales.">
            <RankBars rows={data.sales.byAgency} what="units sold" sub={(b) => moneyShort(amountOf(b))} empty="No agency sold a unit for these filters."
              drill={(b) => drillOf('sales', `Units sold · ${b.label}`, null, narrowBy.agency(b))} />
          </Panel>
          <Panel title="Agencies by class" hint="Press a bar for the agencies in it.">
            <RankBars rows={data.agencies.classes.map((b) => ({ ...b, label: AGENCY_CLASS_LABEL[clsOf(b)] ?? b.label }))} what="agencies" color={p.info.main}
              empty="No agency is in a class yet."
              drill={(b) => drillOf('agencies', `Agencies: ${b.label}`, clsOf(b))} />
          </Panel>
        </Split>
      </Section>

      <Split cols="1fr 1fr">
        <Section title="Needs attention" hint="What is late or has gone quiet. Each line opens its records.">
          <AttentionList items={data.attention} onOpen={(a) => open(drillOf(a.figure, a.label, a.figureKey))} />
        </Section>
        <Section title="Communication by channel" hint="Calls and messages with agencies, by how they were made.">
          <ShareDonut rows={data.communication.byChannel} what="communications" colorOf={(b) => CHANNEL_COLOR[b.key as Channel] ?? '#9CA3AF'}
            onPick={(b) => open(drillOf('communications', `Communications · ${CHANNEL_LABEL[b.key as Channel] ?? b.label}`, b.key))} />
        </Section>
      </Split>

      <SalesByMonth />
    </>
  );
}

export function CommunicationSection() {
  const { data, open } = useIntel();
  const theme = useTheme();
  const h = data.headline;
  const c = data.communication;
  const week = useMemo(() => presetRange('this_week'), []);
  const month = useMemo(() => presetRange('this_month'), []);
  return (
    <>
      <Section title="Communication with agencies" hint="Every call and message with an agency: reported by a salesperson, or in the phone log. A call in both is counted once.">
        <Box sx={{ mb: 2.5 }}>
          <Grid min={150}>
            <Measure label="Communications" count={h.communications.value} tone="#7C3AED" drill={statDrill(h.communications, 'Communications')} />
            <Measure label="Phone calls" count={h.calls.value} tone={theme.palette.primary.main} drill={statDrill(h.calls, 'Phone calls')} />
            <Measure label="Messages" count={h.texts.value} drill={statDrill(h.texts, 'Messages')} />
            <Measure label="Calls this week" count={h.callsThisWeek.value} sub="Monday to Sunday"
              drill={{ ...statDrill(h.callsThisWeek, 'Calls this week', week), dates: 'own' }} />
            <Measure label="Calls this month" count={h.callsThisMonth.value}
              drill={{ ...statDrill(h.callsThisMonth, 'Calls this month', month), dates: 'own' }} />
            <Measure label="Agencies contacted" count={h.agenciesContacted.value} tone={theme.palette.success.main} drill={statDrill(h.agenciesContacted, 'Agencies contacted')} />
          </Grid>
        </Box>
        <Split cols="1fr 1fr">
          <Panel title="By communication type" hint="Phone, LINE, WhatsApp, WeChat and the rest. Press one for its records.">
            <ShareDonut rows={c.byChannel} what="communications" colorOf={(b) => CHANNEL_COLOR[b.key as Channel] ?? '#9CA3AF'}
              onPick={(b) => open(drillOf('communications', `Communications · ${CHANNEL_LABEL[b.key as Channel] ?? b.label}`, b.key))} />
          </Panel>
          <Panel title="By salesperson">
            <RankBars people rows={c.bySeller} what="communications" empty="Nobody communicated with an agency for these filters." color="#7C3AED"
              drill={(b) => drillOf('communications', `Communications · ${b.label}`, null, narrowBy.seller(b))} />
          </Panel>
        </Split>
        <Panel title="Day by day" hint="Calls and messages, a day a bar. Press a part of a bar for those records.">
          <Columns stacked label="Communications day by day" rows={c.byDay} tick={(b) => dayLabel(b.key)} empty="No communication on these days."
            series={[
              { id: 'calls', label: 'Calls', color: SERIES[0], get: (b) => extraOf(b, 'calls'), onPick: (b) => open(drillOf('calls', `Calls on ${dayLabel(b.key)}`, null, narrowBy.period(b))) },
              { id: 'texts', label: 'Messages', color: SERIES[1], get: (b) => extraOf(b, 'texts'), onPick: (b) => open(drillOf('texts', `Messages on ${dayLabel(b.key)}`, null, narrowBy.period(b))) },
            ]} />
        </Panel>
      </Section>

      <Section title="Follow-ups" hint="The follow-ups the communications asked for: still open, done, and past their date.">
        <Grid min={150}>
          <Measure label="Open" count={c.followUps.open.value} tone={theme.palette.info.main} drill={statDrill(c.followUps.open, 'Follow-ups still open')} />
          <Measure label="Done" count={c.followUps.done.value} tone={theme.palette.success.main} drill={statDrill(c.followUps.done, 'Follow-ups done')} />
          <Measure label="Overdue" count={c.followUps.overdue.value} tone={theme.palette.error.main} drill={statDrill(c.followUps.overdue, 'Follow-ups past their date')} />
        </Grid>
      </Section>
    </>
  );
}

export function VisitsSection() {
  const { data, open } = useIntel();
  const theme = useTheme();
  const h = data.headline;
  const v = data.visits;
  return (
    <>
      <Section title="Our team visited agencies" hint="Visits our salespeople made to an agency's office: checked in, reported or finished. One visit recorded in two places is counted once.">
        <Box sx={{ mb: 2.5 }}>
          <Grid min={160}>
            <Measure label="Visits to agencies" count={h.visits.value} tone={theme.palette.primary.main} drill={statDrill(h.visits, 'Our team visited agencies')} />
            <Measure label="Agencies contacted" count={h.agenciesContacted.value} drill={statDrill(h.agenciesContacted, 'Agencies contacted')} />
          </Grid>
        </Box>
        <Split cols="1fr 1fr">
          <Panel title="By salesperson">
            <RankBars people rows={v.bySeller} what="visits" empty="No visit to an agency for these filters."
              drill={(b) => drillOf('visits', `Visits · ${b.label}`, null, narrowBy.seller(b))} />
          </Panel>
          <Panel title="By purpose" hint="What the visit was for, as the salesperson reported it.">
            {/* the records key purpose:<purpose> lists exactly the visits of this bar, "Not stated" included */}
            <RankBars rows={v.byPurpose} what="visits" empty="No purpose reported for these visits." color={SERIES[2]}
              drill={(b) => drillOf('visits', `Visits · ${b.label}`, `purpose:${b.key}`)} />
          </Panel>
        </Split>
        <Panel title="Day by day" hint="Visits both ways, a day a bar. Press a part of a bar for those visits.">
          <Columns stacked label="Visits day by day" rows={v.byDay} tick={(b) => dayLabel(b.key)} empty="No visit on these days."
            series={[
              { id: 'visits', label: 'We visited agencies', color: theme.palette.primary.main, get: (b) => (b.extra ? extraOf(b, 'visits') : b.value),
                onPick: (b) => open(drillOf('visits', `Visits on ${dayLabel(b.key)}`, null, narrowBy.period(b))) },
              { id: 'visitedUs', label: 'Agencies visited us', color: SERIES[1], get: (b) => extraOf(b, 'visitedUs'),
                onPick: (b) => open(drillOf('visited_us', `Showroom visits on ${dayLabel(b.key)}`, null, narrowBy.period(b))) },
            ]} />
        </Panel>
      </Section>

      <Section title="Agencies visited our office / showroom" hint="Office visits by an agency and showroom appointments that took place; each visit once.">
        <Split cols="1fr 2fr">
          <Grid min={160}>
            <Measure label="Agency visits to us" count={h.visitedUs.value} tone={theme.palette.info.main} drill={statDrill(h.visitedUs, 'Agencies visited our office / showroom')} />
          </Grid>
          <Panel title="By project they came for">
            <RankBars rows={v.visitedUsByProject} what="showroom visits" empty="No agency visited the showroom for these filters." color={theme.palette.info.main}
              drill={(b) => drillOf('visited_us', `Showroom visits · ${b.label}`, null, narrowBy.project(b))} />
          </Panel>
        </Split>
      </Section>
    </>
  );
}

export function CustomersSection() {
  const { data } = useIntel();
  const theme = useTheme();
  const h = data.headline;
  const c = data.customers;
  return (
    <Section title="Customers" hint="Customers agencies introduced, each counted once however many times they came, and every customer registered in the period.">
      <Box sx={{ mb: 2.5 }}>
        <Grid min={150}>
          <Measure label="Introduced by agencies" count={h.customers.value} tone={theme.palette.success.main} drill={statDrill(h.customers, 'Customers introduced by agencies')} />
          <Measure label="Enquiries (registered)" count={h.enquiries.value} drill={statDrill(h.enquiries, 'Customers registered')} />
          <Measure label="Conversion" value={pct(h.conversion.rate)} count={h.conversion.bought} sub={`${num(h.conversion.bought)} of ${num(h.conversion.customers)} bought`}
            drill={drillOf('enquiries', 'Customers registered who bought', null, { customerStatus: 'customer' })} />
          {c.byStatus.map((b) => (b.key === 'customer'
            // owner, 2026-12-27: Bought is the units sold, as on the Sales tab - not the customers whose status says bought
            ? <Measure key={b.key} label={CUSTOMER_STATUS_LABEL.customer} count={h.sales.value} tone={theme.palette.success.main} sub="units sold, as on Sales"
                drill={statDrill(h.sales, 'Units sold')} />
            : <Measure key={b.key} label={CUSTOMER_STATUS_LABEL[b.key as CustomerStatus] ?? b.label} count={b.value}
                drill={drillOf('customers', `Customers · ${CUSTOMER_STATUS_LABEL[b.key as CustomerStatus] ?? b.label}`, b.key)} />
          ))}
        </Grid>
      </Box>
      <Split cols="1fr 1fr">
        <Panel title="By agency" hint="Which agencies brought the most customers.">
          <RankBars rows={c.byAgency} what="customers" color={theme.palette.success.main} empty="No agency introduced a customer for these filters."
            drill={(b) => drillOf('customers', `Customers · ${b.label}`, null, narrowBy.agency(b))} />
        </Panel>
        <Panel title="By salesperson">
          <RankBars people rows={c.bySeller} what="customers" color={theme.palette.success.main} empty="No customer for these filters."
            drill={(b) => drillOf('customers', `Customers · ${b.label}`, null, narrowBy.seller(b))} />
        </Panel>
      </Split>
      <Panel title="By project of interest">
        <RankBars rows={c.byProject} what="customers" empty="No customer named a project for these filters."
          drill={(b) => drillOf('customers', `Customers · ${b.label}`, null, narrowBy.project(b))} />
      </Panel>
    </Section>
  );
}

export function JourneySection() {
  const { data, open } = useIntel();
  const j = data.journey;
  return (
    <Section title="Customer journey" hint={`From the agency's introduction to the sale: how many of the ${num(j.cohort)} customers in the journey reached each step, and what share of the step before. Press a step for its customers.`}>
      <JourneyFunnel steps={j.steps} cohort={j.cohort} onPick={(s) => open(drillOf('journey', `Customer journey · ${JOURNEY_LABEL[s.step]}`, s.step))} />
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
        A step counts a customer who reached it, whether or not every step before it was recorded. Lost counts the customers whose journey ended without a sale.
        {j.steps.length > 1 && (() => {
          const sold = j.steps.find((s) => s.step === 'sold');
          return sold ? ` ${pct(share(sold.value, j.cohort))} of the journey ended in a sale.` : '';
        })()}
      </Typography>
    </Section>
  );
}

const TASK_COLOR: Record<TaskState, 'info' | 'primary' | 'success' | 'error' | 'grey'> = {
  pending: 'info', in_progress: 'primary', completed: 'success', overdue: 'error', cancelled: 'grey',
};

export function TasksSection() {
  const { data, filters, reload } = useIntel();
  const theme = useTheme();
  const t = data.headline.tasks;
  const [state, setState] = usePageState<TaskState>('mgmt.taskState', 'overdue');
  const [q, setQ] = usePageState('mgmt.taskQ', '');
  const [pages, setPages] = usePageState('mgmt.taskPages', 1);
  // Add a task from here (owner, 2026-12-28: "add task from here also"). The shared Add task form, as
  // on the agency, the customer and the deal. A form box is plain state: Back leaves it, it is not a step.
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const done = t.completed.value;
  const due = t.completed.value + t.pending.value + t.overdue.value + t.in_progress.value;
  const colour = (s: TaskState) => (TASK_COLOR[s] === 'grey' ? theme.palette.text.disabled : theme.palette[TASK_COLOR[s]].main);
  const pick = (s: TaskState) => { setState(s); setQ(''); setPages(1); };
  return (
    <Section title="Tasks" hint={`Tasks due in the period, as management reads them: overdue is the app's one rule. ${due ? `${pct(share(done, due))} of those not cancelled are completed.` : ''} Press a figure for its tasks below; a row opens the task, where it is completed with its report.`}>
      <HeadRow min={150}>
        {TASK_STATES.map((s) => (
          <HeadTile key={s} label={TASK_STATE_LABEL[s]} value={num(t[s].value)} count={t[s].value} color={colour(s)} active={state === s}
            onClick={() => pick(s)} />
        ))}
        <Button variant="outlined" startIcon={<AddTaskRoundedIcon />} onClick={() => { setAdded(false); setAdding(true); }}
          sx={{
            minHeight: 96, borderRadius: 2, borderStyle: 'dashed', borderWidth: 2, fontSize: 16, fontWeight: 700,
            '&:hover': { borderStyle: 'dashed', borderWidth: 2 },
          }}>
          Add task
        </Button>
      </HeadRow>
      {added && (
        <Alert severity="success" onClose={() => setAdded(false)} sx={{ mb: 1.5 }}>
          Task added. It counts here once it is due in the period you are looking at.
        </Alert>
      )}
      <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>{TASK_STATE_LABEL[state]} tasks</Typography>
      <RecordsView embedded drill={statDrill(t[state], `${TASK_STATE_LABEL[state]} tasks`)} base={filters} search={q} onSearch={setQ}
        pages={pages} onPages={setPages} onChanged={reload} />
      {adding && <AddTaskDialog open onClose={() => setAdding(false)} onCreated={() => { setAdded(true); reload(); }} />}
    </Section>
  );
}

import { useCallback, useMemo } from 'react';
import { usePageState } from '../../hooks/usePageState';
import { presetRange } from '../dateRangePresets';
import type { IntelFilters } from '../../api/intelligence';

/**
 * Every filter of the Management Dashboard, each in the page's memory AND in the address under the
 * name the API uses (FILTER_KEYS): Back from a record, Forward, a reload and a shared link all come
 * back to the same filters (owner, 2026-12-24: "remember the selected filters when moving between
 * reports, records and back").
 *
 * One `usePageState` per filter, written out rather than looped, so each is a plain hook call in a
 * fixed order. Several values of one filter are one comma-separated string, as the API reads them.
 * The dates start on This Month (Bangkok days); a value at its default is left out of the address.
 */
export function useIntelFilters() {
  const month = useMemo(() => presetRange('this_month'), []);
  const [from, setFrom] = usePageState('mgmt.from', month.from, { url: 'from' });
  const [to, setTo] = usePageState('mgmt.to', month.to, { url: 'to' });
  const [agencyId, setAgencyId] = usePageState('mgmt.agencyId', '', { url: 'agencyId' });
  const [sellerId, setSellerId] = usePageState('mgmt.sellerId', '', { url: 'sellerId' });
  const [teamId, setTeamId] = usePageState('mgmt.teamId', '', { url: 'teamId' });
  const [project, setProject] = usePageState('mgmt.project', '', { url: 'project' });
  const [building, setBuilding] = usePageState('mgmt.building', '', { url: 'building' });
  const [unit, setUnit] = usePageState('mgmt.unit', '', { url: 'unit' });
  const [customer, setCustomer] = usePageState('mgmt.customer', '', { url: 'customer' });
  const [activity, setActivity] = usePageState('mgmt.activity', '', { url: 'activity' });
  const [channel, setChannel] = usePageState('mgmt.channel', '', { url: 'channel' });
  const [customerStatus, setCustomerStatus] = usePageState('mgmt.customerStatus', '', { url: 'customerStatus' });
  const [reservationStatus, setReservationStatus] = usePageState('mgmt.reservationStatus', '', { url: 'reservationStatus' });
  const [saleStatus, setSaleStatus] = usePageState('mgmt.saleStatus', '', { url: 'saleStatus' });
  const [q, setQ] = usePageState('mgmt.q', '', { url: 'q' });

  const filters: IntelFilters = useMemo(() => ({
    from, to, agencyId, sellerId, teamId, project, building, unit, customer, activity, channel, customerStatus, reservationStatus, saleStatus, q,
  }), [from, to, agencyId, sellerId, teamId, project, building, unit, customer, activity, channel, customerStatus, reservationStatus, saleStatus, q]);

  const set = useCallback((part: IntelFilters) => {
    const setters: Record<keyof IntelFilters, (v: string) => void> = {
      from: setFrom, to: setTo, agencyId: setAgencyId, sellerId: setSellerId, teamId: setTeamId, project: setProject, building: setBuilding,
      unit: setUnit, customer: setCustomer, activity: setActivity, channel: setChannel, customerStatus: setCustomerStatus,
      reservationStatus: setReservationStatus, saleStatus: setSaleStatus, q: setQ,
    };
    for (const [k, v] of Object.entries(part) as [keyof IntelFilters, string | undefined][]) setters[k]?.(v ?? '');
  }, [setFrom, setTo, setAgencyId, setSellerId, setTeamId, setProject, setBuilding, setUnit, setCustomer, setActivity, setChannel, setCustomerStatus, setReservationStatus, setSaleStatus, setQ]);

  /** Everything back to This Month and no other filter. */
  const clear = useCallback(() => set({
    from: month.from, to: month.to, agencyId: '', sellerId: '', teamId: '', project: '', building: '', unit: '', customer: '',
    activity: '', channel: '', customerStatus: '', reservationStatus: '', saleStatus: '', q: '',
  }), [set, month]);

  return { filters, set, clear, defaultRange: month };
}

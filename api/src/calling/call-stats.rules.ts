/**
 * Call statistics groups (owner, 2026-11-19). `CallingService.stats` asks the database for the calls
 * counted per (device, employee, direction, status) - all of them and the ones with an AI summary -
 * and this folds them into the groups the page reads: one per person x direction x status.
 *
 * person = the device name, else the employee's name, else 'Unknown' - the label the Call Log's
 * Person / Device filter already uses (`c.deviceName || c.employeeName`), so a row in the ranking
 * and the filter it sets name the same calls.
 */
export interface DbGroup {
  deviceName: string | null;
  employeeId: string | null;
  direction: string;
  status: string;
  _count: { _all: number };
  _sum?: { durationSec: number | null } | null;
}

export interface CallGroup { person: string; direction: string; status: string; calls: number; talkSec: number; withAi: number }

export const UNKNOWN_PERSON = 'Unknown';

export function personOf(deviceName: string | null, employeeId: string | null, nameOf: Map<string, string>): string {
  const device = (deviceName ?? '').trim();
  if (device) return device;
  const emp = employeeId ? (nameOf.get(employeeId) ?? '').trim() : '';
  return emp || UNKNOWN_PERSON;
}

export function foldCallGroups(all: DbGroup[], ai: DbGroup[], nameOf: Map<string, string>): CallGroup[] {
  const key = (g: Pick<DbGroup, 'deviceName' | 'employeeId' | 'direction' | 'status'>) =>
    JSON.stringify([personOf(g.deviceName, g.employeeId, nameOf), g.direction, g.status]);
  const aiCount = new Map<string, number>();
  for (const g of ai) aiCount.set(key(g), (aiCount.get(key(g)) ?? 0) + g._count._all);
  const out = new Map<string, CallGroup>();
  for (const g of all) {
    const k = key(g);
    const row = out.get(k) ?? { person: personOf(g.deviceName, g.employeeId, nameOf), direction: g.direction, status: g.status, calls: 0, talkSec: 0, withAi: 0 };
    row.calls += g._count._all;
    row.talkSec += Number(g._sum?.durationSec ?? 0) || 0;
    out.set(k, row);
  }
  // the AI count per folded group (two device/employee pairs can fold into one person)
  for (const [k, row] of out) row.withAi = aiCount.get(k) ?? 0;
  return [...out.values()];
}

/**
 * Inventory permissions — checked on the server for every mutating endpoint.
 *
 * Decided from user.role (the permanent guard role), never activeRole: an admin
 * working as sales must not lock themselves out. "Agency Support" is not a role
 * but an Employee.position, resolved the way management.service.ts does it.
 */
import { ForbiddenException } from '@nestjs/common';
import { SUPPORT_MANAGER_POSITIONS } from '../common/positions';

export const SUPPORT_POSITIONS: string[] = ['agency_support', ...SUPPORT_MANAGER_POSITIONS];

export interface InventoryActor {
  userId: string;
  role?: string;
  position?: string | null;
}

const isManager = (a: InventoryActor) =>
  a.role === 'super_admin' || a.role === 'admin' || a.role === 'manager';

const isSupport = (a: InventoryActor) => !!a.position && SUPPORT_POSITIONS.includes(a.position);

export const inventoryCan = {
  /** everyone signed in can read stock levels */
  view: (_a: InventoryActor) => true,
  /** create / edit / archive stock locations */
  manageLocations: (a: InventoryActor) => isManager(a),
  /** post receive / issue / adjustment / transfer / return */
  postTransaction: (a: InventoryActor) => isManager(a) || isSupport(a),
};

export function assertInventory(a: InventoryActor, cap: keyof typeof inventoryCan, what: string): void {
  if (!inventoryCan[cap](a)) {
    throw new ForbiddenException(`Your role cannot ${what}`);
  }
}

export function inventoryCapabilities(a: InventoryActor) {
  return {
    view: inventoryCan.view(a),
    manageLocations: inventoryCan.manageLocations(a),
    postTransaction: inventoryCan.postTransaction(a),
  };
}

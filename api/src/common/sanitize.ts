/**
 * Mass-assignment guard for endpoints that spread a raw request body straight
 * into a Prisma create/update (`data: dto`). Strips system-managed fields that a
 * client must never be able to set/overwrite, regardless of the model.
 *
 * Mirrors CustomerLeadService.PROTECTED_FIELDS so behaviour is consistent across
 * modules. Use at the service layer — it does not depend on class-validator, so
 * it is safe even for endpoints whose body is typed `any` / `Record<string,unknown>`.
 */
export const SYSTEM_FIELDS: readonly string[] = [
  'id',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'dataSource',
  'dataScope',
  'reportEligible',
  'importBatchId',
  'importedByUserId',
  'importedAt',
  'originalCreatedAt',
  'externalRecordId',
  'activatedAt',
  'activatedByUserId',
  'venioDealNo',
];

/**
 * Return a shallow copy of `dto` with all system-managed fields removed.
 * Non-object input is returned as-is. Pass `extra` to strip additional
 * model-specific fields (e.g. ownership ids the client shouldn't set).
 */
export function stripSystemFields<T extends Record<string, any>>(dto: T, extra: string[] = []): Partial<T> {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) return dto as Partial<T>;
  const out: Record<string, any> = { ...dto };
  for (const k of SYSTEM_FIELDS) delete out[k];
  for (const k of extra) delete out[k];
  return out as Partial<T>;
}

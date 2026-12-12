/**
 * Settings a manager changes in the app, one row per key (2026-12-10). The online-lead rules are the
 * first (online-sale/lead-rules.rules.ts).
 *
 * There was no such place: every other switch is an environment variable (common/feature-flags.ts,
 * changed by a deploy) or a one-row table of its own (deals_settings, daily_planning_compliance_settings).
 * A rule the managers own cannot wait for a deploy, and the next such setting needs no table of its own.
 *
 * The table is made at startup (prisma.service.ts ensureAppSettings). The value is JSON, and it is read
 * by its owner's parser, never trusted as stored: a key nobody saved yet reads as `null`, which means
 * "every default".
 */
export interface AppSettingsDb {
  $queryRawUnsafe<T = unknown>(sql: string, ...values: unknown[]): Promise<T>;
}

export interface StoredSetting { value: unknown; updatedAt: Date; updatedById: string | null }

export async function readAppSetting(db: AppSettingsDb, key: string): Promise<StoredSetting | null> {
  const rows = await db.$queryRawUnsafe<{ value: unknown; updated_at: Date | string; updated_by_id: string | null }[]>(
    `SELECT "value", "updated_at", "updated_by_id" FROM "app_settings" WHERE "key" = $1`, key,
  );
  const r = rows?.[0];
  return r ? { value: r.value, updatedAt: new Date(r.updated_at), updatedById: r.updated_by_id ?? null } : null;
}

/** Saves the whole value of one key. Returns when it was saved, which is also the key's new version. */
export async function writeAppSetting(db: AppSettingsDb, key: string, value: unknown, userId: string | null): Promise<Date> {
  const rows = await db.$queryRawUnsafe<{ updated_at: Date | string }[]>(
    `INSERT INTO "app_settings" ("key", "value", "updated_by_id", "updated_at") VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updated_by_id" = EXCLUDED."updated_by_id", "updated_at" = now()
     RETURNING "updated_at"`,
    key, JSON.stringify(value), userId,
  );
  return new Date(rows[0].updated_at);
}

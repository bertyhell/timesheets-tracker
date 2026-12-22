import type { DatabaseSync } from 'node:sqlite';

export type UpdateAutoTagBlacklistEntryParams = {
  id: string;
  variable: string;
  operator: string;
  value: string;
};

/** Returns the number of updated rows: 0 when there is no entry with this id. */
export function updateAutoTagBlacklistEntry(
  db: DatabaseSync,
  params: UpdateAutoTagBlacklistEntryParams
): number {
  const sql = `
    UPDATE autoTagBlacklist
    SET variable = ?, operator = ?, value = ?
    WHERE id = ?
  `;
  const result = db.prepare(sql).run(params.variable, params.operator, params.value, params.id);
  return Number(result.changes);
}

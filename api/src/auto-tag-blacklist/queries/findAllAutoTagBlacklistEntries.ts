import type { DatabaseSync } from 'node:sqlite';

export type AutoTagBlacklistEntryRow = {
  id: string;
  variable: string;
  operator: string;
  value: string;
};

export function findAllAutoTagBlacklistEntries(db: DatabaseSync): AutoTagBlacklistEntryRow[] {
  const sql = `
    SELECT id, variable, operator, value
    FROM autoTagBlacklist
    ORDER BY createdAt DESC, rowid DESC
  `;
  return db.prepare(sql).all() as AutoTagBlacklistEntryRow[];
}

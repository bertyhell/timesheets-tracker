import type { DatabaseSync } from 'node:sqlite';

export type CreateAutoTagBlacklistEntryParams = {
  id: string;
  variable: string;
  operator: string;
  value: string;
  createdAt: string;
};

export function createAutoTagBlacklistEntry(
  db: DatabaseSync,
  params: CreateAutoTagBlacklistEntryParams
): void {
  const sql = `
    INSERT INTO autoTagBlacklist (id, variable, operator, value, createdAt)
    VALUES (?, ?, ?, ?, ?)
  `;
  db.prepare(sql).run(params.id, params.variable, params.operator, params.value, params.createdAt);
}

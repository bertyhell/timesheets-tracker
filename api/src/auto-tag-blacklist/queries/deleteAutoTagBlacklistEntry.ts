import type { DatabaseSync } from 'node:sqlite';

export function deleteAutoTagBlacklistEntry(db: DatabaseSync, params: { id: string }): void {
  db.prepare('DELETE FROM autoTagBlacklist WHERE id = ?').run(params.id);
}

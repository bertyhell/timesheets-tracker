import type { AutoTagBlacklistEntryDto } from '../generated/api/types.gen';

import { ConditionOperator, ConditionVariable } from '../types/types';

type BlacklistRule = Omit<AutoTagBlacklistEntryDto, 'id'>;

/** Compares the same way the api matches rule conditions: only regexes are case-sensitive. */
function doesValueMatch(value: string, entry: BlacklistRule): boolean {
  switch (entry.operator) {
    case ConditionOperator.contains:
      return value.toLowerCase().includes(entry.value.toLowerCase());
    case ConditionOperator.isExact:
      return value.toLowerCase() === entry.value.toLowerCase();
    case ConditionOperator.matchesRegex:
      try {
        return new RegExp(entry.value).test(value);
      } catch {
        return false;
      }
    default:
      return false;
  }
}

/** Whether a condition that would be suggested for a new rule is on the blacklist. */
export function isBlacklisted(
  condition: { variable: string | null; value: string },
  entries: BlacklistRule[]
): boolean {
  return entries.some(
    (entry) =>
      (entry.variable === ConditionVariable.anyVariable || entry.variable === condition.variable) &&
      doesValueMatch(condition.value, entry)
  );
}

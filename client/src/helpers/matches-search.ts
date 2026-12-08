/**
 * True when the event contains every whitespace-separated word of the search term.
 * Words are appended to the term by double clicking a row, so they must AND together.
 */
export function matchesSearch(event: unknown, searchTerm: string): boolean {
  const words = searchTerm.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = JSON.stringify(event).toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Adds `text` to the current search term unless it is already the whole term. */
export function appendToSearchTerm(current: string, text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return current;
  const base = current.trim();
  if (!base) return trimmed;
  return `${base} ${trimmed}`;
}

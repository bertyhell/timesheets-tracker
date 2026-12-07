import type { TimelineEventDto } from '../../../generated/api/types.gen';

/**
 * Leftover pieces shorter than this are dropped. A range snapped to a tag edge can come out a
 * millisecond off, which would otherwise leave a sliver of the tag behind. The api uses the same
 * threshold, so the optimistic result matches what comes back after the refetch.
 */
const MIN_REMNANT_MS = 1000;

export interface RangeCut {
  events: TimelineEventDto[];
  deletedCount: number;
  shortenedCount: number;
  splitCount: number;
}

/**
 * Clears the range `startMs`–`endMs` out of a list of tag events, the way the api does it: events
 * inside the range are removed, events that stick out on one side are shortened, and an event that
 * covers the whole range is split around it.
 */
export function cutEventsOutOfRange(
  events: TimelineEventDto[],
  startMs: number,
  endMs: number
): RangeCut {
  const result: RangeCut = { events: [], deletedCount: 0, shortenedCount: 0, splitCount: 0 };
  const startedAt = new Date(startMs).toISOString();
  const endedAt = new Date(endMs).toISOString();

  for (const event of events) {
    const eventStartMs = new Date(event.startedAt).getTime();
    const eventEndMs = new Date(event.endedAt).getTime();
    if (eventStartMs >= endMs || eventEndMs <= startMs) {
      result.events.push(event);
      continue;
    }

    const leftRemnantMs = startMs - eventStartMs;
    const rightRemnantMs = eventEndMs - endMs;
    const keepsLeft = leftRemnantMs > 0 && leftRemnantMs >= MIN_REMNANT_MS;
    const keepsRight = rightRemnantMs > 0 && rightRemnantMs >= MIN_REMNANT_MS;

    if (keepsLeft && keepsRight) {
      result.splitCount++;
      result.events.push(
        { ...event, endedAt: startedAt },
        { ...event, id: 'optimistic-tag-' + crypto.randomUUID(), startedAt: endedAt }
      );
    } else if (keepsLeft) {
      result.shortenedCount++;
      result.events.push({ ...event, endedAt: startedAt });
    } else if (keepsRight) {
      result.shortenedCount++;
      result.events.push({ ...event, startedAt: endedAt });
    } else {
      result.deletedCount++;
    }
  }

  return result;
}

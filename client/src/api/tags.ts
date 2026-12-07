import { client } from '../generated/api/client.gen';

/**
 * Clears every tag out of a time range: tags inside it are deleted, tags partly inside it are
 * shortened and a tag covering the whole range is split around it.
 */
export const deleteTagsInRange = (startedAt: string, endedAt: string) =>
  client.delete({
    url: '/api/tags',
    query: { startedAt, endedAt },
    throwOnError: true,
  });

import type { DatabaseSync } from 'node:sqlite';

import { Inject, Injectable } from '@nestjs/common';
import { max, min } from 'date-fns';
import { unflatten } from 'nested-objects-util';
import { v4 as uuid } from 'uuid';

import type { Tag } from '../types/types';

import { DatabaseService } from '../database/database.service';
import { CustomError } from '../shared/CustomError';
import { CreateTagDto } from './dto/create-tag.dto';
import { UpdateTagDto } from './dto/update-tag.dto';
import { createTag } from './queries/createTag';
import { deleteTag } from './queries/deleteTag';
import { findAllTags } from './queries/findAllTags';
import { findOneTag } from './queries/findOneTag';
import { findOverlappingTags } from './queries/findOverlappingTags';
import { updateTag } from './queries/updateTag';
import { updateTagNote } from './queries/updateTagNote';
import { updateTagTime } from './queries/updateTagTime';

@Injectable()
export class TagsService {
  constructor(@Inject(DatabaseService) private databaseService: DatabaseService) {}

  private adapt(rawTag: Record<string, any>): Tag {
    return unflatten(rawTag);
  }

  async findAll(startedAt: string, endedAt: string): Promise<Tag[]> {
    try {
      const rawTags = findAllTags(this.databaseService.getDb(), {
        startedAt,
        endedAt,
      });

      return rawTags.map(this.adapt);
    } catch (err) {
      const error = new CustomError('Failed to fetch all tags from the database', err, {
        startedAt,
        endedAt,
      });
      console.error(error);
      throw error;
    }
  }

  async findOne(id: string): Promise<Tag> {
    try {
      const rawTag = findOneTag(this.databaseService.getDb(), { id });

      return this.adapt(rawTag);
    } catch (err) {
      const error = new CustomError('Failed to fetch one tag from the database', err, { id });
      console.error(error);
      throw error;
    }
  }

  async create(createTagDto: CreateTagDto): Promise<Tag> {
    let id: string | null = null;
    try {
      const db = this.databaseService.getDb();

      // Normalise start/end order
      let effectiveStart = min([new Date(createTagDto.startedAt), new Date(createTagDto.endedAt)]);
      let effectiveEnd = max([new Date(createTagDto.startedAt), new Date(createTagDto.endedAt)]);

      // ── Pass 1: iteratively merge overlaps with the same tagName and note ─
      // Tags with the same name but a different note are kept separate (cut in pass 2),
      // otherwise one of the notes would be lost.
      // The merge may extend the range, which can uncover more same-name tags,
      // so repeat until the range stabilises.
      const newNote = normalizeNote(createTagDto.note);
      let changed = true;
      while (changed) {
        changed = false;
        const overlapping = findOverlappingTags(db, {
          startedAt: effectiveStart.toISOString(),
          endedAt: effectiveEnd.toISOString(),
        });

        for (const existing of overlapping) {
          if (
            existing.tagNameId !== createTagDto.tagNameId ||
            normalizeNote(existing.note) !== newNote
          ) {
            continue;
          }

          const existingStart = new Date(existing.startedAt);
          const existingEnd = new Date(existing.endedAt);
          const newStart = min([effectiveStart, existingStart]);
          const newEnd = max([effectiveEnd, existingEnd]);

          if (newStart < effectiveStart || newEnd > effectiveEnd) {
            effectiveStart = newStart;
            effectiveEnd = newEnd;
            changed = true;
          }

          deleteTag(db, { id: existing.id });
        }
      }

      // ── Pass 2: cut all remaining overlaps (different tagName or note) ────
      cutTagsOutOfRange(db, effectiveStart, effectiveEnd);

      // ── Create the new (possibly merged) tag ─────────────────────────────
      id = uuid();
      await createTag(db, {
        id,
        tagNameId: createTagDto.tagNameId,
        startedAt: effectiveStart.toISOString(),
        endedAt: effectiveEnd.toISOString(),
        note: createTagDto.note ?? null,
      });

      return this.findOne(id);
    } catch (err) {
      const error = new CustomError('Failed to create a tag entry in the database', err, {
        id,
        createTagDto,
      });
      console.error(error);
      throw error;
    }
  }

  async update(id: string, updateTagDto: UpdateTagDto): Promise<Tag> {
    try {
      if (
        updateTagDto.tagNameId == null &&
        updateTagDto.startedAt == null &&
        updateTagDto.endedAt == null
      ) {
        // Only the note is being updated (e.g. rewriting the note before syncing to Productive)
        await updateTagNote(
          this.databaseService.getDb(),
          { note: updateTagDto.note ?? null },
          { id }
        );
      } else if (updateTagDto.tagNameId == null) {
        // Only time fields are being updated (e.g. from a resize drag)
        await updateTagTime(
          this.databaseService.getDb(),
          {
            startedAt: updateTagDto.startedAt,
            endedAt: updateTagDto.endedAt,
          },
          { id }
        );
      } else {
        await updateTag(
          this.databaseService.getDb(),
          {
            tagNameId: updateTagDto.tagNameId,
            startedAt: updateTagDto.startedAt,
            endedAt: updateTagDto.endedAt,
            note: updateTagDto.note ?? null,
          },
          { id }
        );
      }

      return await this.findOne(id);
    } catch (err) {
      const error = new CustomError('Failed to update tag entry in the database', err, {
        id,
        updateTagDto,
      });
      console.error(error);
      throw error;
    }
  }

  /**
   * Clears every tag out of a time range: tags inside it are deleted, tags that stick out on one
   * side are shortened, and a tag that covers the whole range is split around it.
   */
  async removeRange(startedAt: string, endedAt: string): Promise<void> {
    const db = this.databaseService.getDb();
    try {
      db.exec('BEGIN');
      try {
        // A range snapped to a tag edge can come out a millisecond off, which would leave a sliver
        // of the tag behind, so leftovers shorter than a second go too.
        cutTagsOutOfRange(db, new Date(startedAt), new Date(endedAt), MIN_REMNANT_MS);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } catch (err) {
      const error = new CustomError('Failed to delete tags in a time range', err, {
        startedAt,
        endedAt,
      });
      console.error(error);
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await deleteTag(this.databaseService.getDb(), { id });
    } catch (err) {
      const error = new CustomError('Failed to delete tag entry from the database', err, { id });
      console.error(error);
      throw error;
    }
  }
}

/** Leftover pieces shorter than this are deleted rather than kept when a range is cleared. */
const MIN_REMNANT_MS = 1000;

/**
 * Makes room for the range `start`–`end` by deleting, trimming or splitting every tag that overlaps
 * it. A piece left over outside the range is dropped when it is shorter than `minRemnantMs`.
 */
function cutTagsOutOfRange(db: DatabaseSync, start: Date, end: Date, minRemnantMs = 0): void {
  const overlapping = findOverlappingTags(db, {
    startedAt: start.toISOString(),
    endedAt: end.toISOString(),
  });

  for (const existing of overlapping) {
    const existingStart = new Date(existing.startedAt);
    const existingEnd = new Date(existing.endedAt);

    const leftRemnantMs = start.getTime() - existingStart.getTime();
    const rightRemnantMs = existingEnd.getTime() - end.getTime();
    const keepsLeft = leftRemnantMs > 0 && leftRemnantMs >= minRemnantMs;
    const keepsRight = rightRemnantMs > 0 && rightRemnantMs >= minRemnantMs;

    if (keepsLeft && keepsRight) {
      // The range sits entirely inside the tag → split the tag in two
      updateTagTime(
        db,
        { startedAt: existing.startedAt, endedAt: start.toISOString() },
        { id: existing.id }
      );
      createTag(db, {
        id: uuid(),
        tagNameId: existing.tagNameId,
        startedAt: end.toISOString(),
        endedAt: existing.endedAt,
        note: existing.note,
      });
    } else if (!keepsLeft && !keepsRight) {
      // The tag sits entirely inside the range → delete it
      deleteTag(db, { id: existing.id });
    } else if (keepsLeft) {
      // The tag starts before the range and ends inside it → trim its right side
      updateTagTime(
        db,
        { startedAt: existing.startedAt, endedAt: start.toISOString() },
        { id: existing.id }
      );
    } else {
      // The tag starts inside the range and ends after it → trim its left side
      updateTagTime(
        db,
        { startedAt: end.toISOString(), endedAt: existing.endedAt },
        { id: existing.id }
      );
    }
  }
}

/** Treats a missing note and an empty or whitespace-only note as the same note. */
function normalizeNote(note: string | null | undefined): string {
  return note?.trim() ?? '';
}

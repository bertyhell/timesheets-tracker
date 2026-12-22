import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { v4 as uuid } from 'uuid';

import { DatabaseService } from '../database/database.service';
import { ConditionOperator, ConditionVariable } from '../types/types';
import { AutoTagBlacklistEntryDto } from './dto/response-auto-tag-blacklist-entry.dto';
import {
  BLACKLIST_OPERATORS,
  UpsertAutoTagBlacklistEntryDto,
} from './dto/upsert-auto-tag-blacklist-entry.dto';
import { createAutoTagBlacklistEntry } from './queries/createAutoTagBlacklistEntry';
import { deleteAutoTagBlacklistEntry } from './queries/deleteAutoTagBlacklistEntry';
import { findAllAutoTagBlacklistEntries } from './queries/findAllAutoTagBlacklistEntries';
import { updateAutoTagBlacklistEntry } from './queries/updateAutoTagBlacklistEntry';

/** Stores what should never be suggested as a condition when creating a rule from an event. */
@Injectable()
export class AutoTagBlacklistService {
  constructor(private readonly databaseService: DatabaseService) {}

  findAll(): AutoTagBlacklistEntryDto[] {
    return findAllAutoTagBlacklistEntries(
      this.databaseService.getDb()
    ) as AutoTagBlacklistEntryDto[];
  }

  /** Blacklisting the same thing twice returns the entry that is already there. */
  create(dto: UpsertAutoTagBlacklistEntryDto): AutoTagBlacklistEntryDto {
    const entry = this.validate(dto);

    const existing = this.findAll().find(
      (other) =>
        other.variable === entry.variable &&
        other.operator === entry.operator &&
        other.value === entry.value
    );
    if (existing) {
      return existing;
    }

    const id = uuid();
    createAutoTagBlacklistEntry(this.databaseService.getDb(), {
      id,
      ...entry,
      createdAt: new Date().toISOString(),
    });
    return { id, ...entry };
  }

  update(id: string, dto: UpsertAutoTagBlacklistEntryDto): AutoTagBlacklistEntryDto {
    const entry = this.validate(dto);
    const updatedCount = updateAutoTagBlacklistEntry(this.databaseService.getDb(), {
      id,
      ...entry,
    });
    if (!updatedCount) {
      throw new NotFoundException(`Blacklist entry not found: ${id}`);
    }
    return { id, ...entry };
  }

  remove(id: string): void {
    deleteAutoTagBlacklistEntry(this.databaseService.getDb(), { id });
  }

  /** There is no global ValidationPipe, so the body is checked here before it is stored. */
  private validate(dto: UpsertAutoTagBlacklistEntryDto): UpsertAutoTagBlacklistEntryDto {
    if (!Object.values(ConditionVariable).includes(dto?.variable)) {
      throw new BadRequestException('variable is not a known condition field');
    }
    if (!BLACKLIST_OPERATORS.includes(dto.operator)) {
      throw new BadRequestException(`operator must be one of ${BLACKLIST_OPERATORS.join(', ')}`);
    }
    if (typeof dto.value !== 'string' || !dto.value.trim()) {
      // An empty "contains" would match, and so hide, every suggestion.
      throw new BadRequestException('value must not be empty');
    }
    if (dto.operator === ConditionOperator.matchesRegex) {
      try {
        new RegExp(dto.value);
      } catch (err) {
        throw new BadRequestException((err as Error).message);
      }
    }
    return { variable: dto.variable, operator: dto.operator, value: dto.value };
  }
}

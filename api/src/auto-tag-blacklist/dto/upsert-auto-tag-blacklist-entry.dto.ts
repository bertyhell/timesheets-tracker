import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsEnum, IsString } from 'class-validator';

import { ConditionOperator, ConditionVariable } from '../../types/types';

/**
 * The negated operators are left out on purpose: "never suggest anything that does not contain x"
 * would blacklist nearly every suggestion.
 */
export const BLACKLIST_OPERATORS = [
  ConditionOperator.contains,
  ConditionOperator.isExact,
  ConditionOperator.matchesRegex,
] as const;

export type BlacklistOperator = (typeof BLACKLIST_OPERATORS)[number];

export class UpsertAutoTagBlacklistEntryDto {
  @IsEnum(ConditionVariable)
  @ApiProperty({
    type: String,
    description: 'Field the entry applies to. anyVariable applies to every field',
    example: ConditionVariable.windowTitle,
  })
  variable: ConditionVariable;

  @IsIn(BLACKLIST_OPERATORS)
  @ApiProperty({
    enum: BLACKLIST_OPERATORS,
    description: 'How the value is compared with a suggested condition',
    example: ConditionOperator.isExact,
  })
  operator: BlacklistOperator;

  @IsString()
  @ApiProperty({
    type: String,
    description: 'Text or regex that a suggested condition must not match',
    example: 'New Tab',
  })
  value: string;
}

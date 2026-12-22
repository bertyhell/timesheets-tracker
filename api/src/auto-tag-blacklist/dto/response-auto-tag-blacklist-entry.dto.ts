import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

import { UpsertAutoTagBlacklistEntryDto } from './upsert-auto-tag-blacklist-entry.dto';

export class AutoTagBlacklistEntryDto extends UpsertAutoTagBlacklistEntryDto {
  @IsString()
  @ApiProperty({ type: String, description: 'Uuid of the blacklist entry' })
  id: string;
}

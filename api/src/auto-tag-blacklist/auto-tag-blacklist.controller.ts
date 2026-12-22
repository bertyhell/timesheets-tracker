import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';

import { AutoTagBlacklistService } from './auto-tag-blacklist.service';
import { AutoTagBlacklistEntryDto } from './dto/response-auto-tag-blacklist-entry.dto';
import { UpsertAutoTagBlacklistEntryDto } from './dto/upsert-auto-tag-blacklist-entry.dto';

@ApiTags('auto-tag-blacklist')
@Controller('api/auto-tag-blacklist')
export class AutoTagBlacklistController {
  constructor(private readonly autoTagBlacklistService: AutoTagBlacklistService) {}

  @ApiOkResponse({
    description: 'Get all blacklist entries, newest first',
    type: AutoTagBlacklistEntryDto,
    isArray: true,
  })
  @Get()
  findAll(): AutoTagBlacklistEntryDto[] {
    return this.autoTagBlacklistService.findAll();
  }

  @ApiOkResponse({ description: 'Create a blacklist entry', type: AutoTagBlacklistEntryDto })
  @Post()
  create(@Body() dto: UpsertAutoTagBlacklistEntryDto): AutoTagBlacklistEntryDto {
    return this.autoTagBlacklistService.create(dto);
  }

  @ApiOkResponse({ description: 'Update a blacklist entry', type: AutoTagBlacklistEntryDto })
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpsertAutoTagBlacklistEntryDto
  ): AutoTagBlacklistEntryDto {
    return this.autoTagBlacklistService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string): void {
    this.autoTagBlacklistService.remove(id);
  }
}

import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Query,
  Delete,
  Param,
  Patch,
} from '@nestjs/common';
import { ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import { endOfDay, startOfDay } from 'date-fns';

import type { Tag } from '../types/types';

import { CreateTagDto } from './dto/create-tag.dto';
import { TagDto } from './dto/response-tag.dto';
import { UpdateTagDto } from './dto/update-tag.dto';
import { TagsService } from './tags.service';

@ApiTags('tags')
@Controller('api/tags')
export class TagsController {
  constructor(private readonly tagsService: TagsService) {}

  @ApiOkResponse({
    description: 'Create a new tag entry',
    type: TagDto,
  })
  @Post()
  create(@Body() createTagDto: CreateTagDto) {
    return this.tagsService.create(createTagDto);
  }

  @ApiOkResponse({
    description: 'Get all tag entries filtered by date',
    type: TagDto,
    isArray: true,
  })
  @Get()
  @ApiQuery({
    type: 'string',
    name: 'startedAt',
    required: true,
    example: startOfDay(new Date()).toISOString(),
  })
  @ApiQuery({
    type: 'string',
    name: 'endedAt',
    required: true,
    example: endOfDay(new Date()).toISOString(),
  })
  findAll(
    @Query('startedAt') startedAt: string,
    @Query('endedAt') endedAt: string
  ): Promise<Tag[]> {
    return this.tagsService.findAll(startedAt, endedAt);
  }

  @ApiOkResponse({
    description:
      'Delete the tags in a time range: tags inside it are deleted, tags partly inside it are shortened',
  })
  @Delete()
  @ApiQuery({
    type: 'string',
    name: 'startedAt',
    required: true,
    example: startOfDay(new Date()).toISOString(),
  })
  @ApiQuery({
    type: 'string',
    name: 'endedAt',
    required: true,
    example: endOfDay(new Date()).toISOString(),
  })
  removeRange(@Query('startedAt') startedAt: string, @Query('endedAt') endedAt: string) {
    const start = new Date(startedAt);
    const end = new Date(endedAt);
    if (!startedAt || !endedAt || isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new BadRequestException('startedAt and endedAt must be valid dates');
    }
    if (start >= end) {
      throw new BadRequestException('startedAt must be before endedAt');
    }
    return this.tagsService.removeRange(start.toISOString(), end.toISOString());
  }

  @Get(':id')
  findOne(@Param('id') id: string): Promise<Tag> {
    return this.tagsService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateTagDto: UpdateTagDto) {
    return this.tagsService.update(id, updateTagDto);
  }

  @ApiOkResponse({
    description: 'Delete one tag by id',
  })
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.tagsService.remove(id);
  }
}

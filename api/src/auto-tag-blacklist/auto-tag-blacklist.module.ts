import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { AutoTagBlacklistController } from './auto-tag-blacklist.controller';
import { AutoTagBlacklistService } from './auto-tag-blacklist.service';

@Module({
  imports: [DatabaseModule],
  controllers: [AutoTagBlacklistController],
  providers: [AutoTagBlacklistService],
})
export class AutoTagBlacklistModule {}

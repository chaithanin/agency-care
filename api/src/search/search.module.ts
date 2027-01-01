import { Module } from '@nestjs/common';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [SearchController],
  providers: [SearchService],
  // the search box's agent finds records through this same search (api/src/search-agent)
  exports: [SearchService],
})
export class SearchModule {}

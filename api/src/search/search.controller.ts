import { Controller, Get, Query } from '@nestjs/common';
import { SearchService } from './search.service';

@Controller('search')
export class SearchController {
  constructor(private readonly svc: SearchService) {}

  /** Global search for the Ctrl+K command palette. */
  @Get()
  search(@Query('q') q: string) {
    return this.svc.search(q ?? '');
  }
}

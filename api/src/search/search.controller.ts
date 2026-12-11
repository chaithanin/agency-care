import { Controller, Get, Query } from '@nestjs/common';
import { SearchService } from './search.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('search')
export class SearchController {
  constructor(private readonly svc: SearchService) {}

  /** Global search for the Ctrl+K command palette. Customers, deals and agencies are the caller's sight. */
  @Get()
  search(@CurrentUser() user: RequestUser, @Query('q') q: string) {
    return this.svc.search(q ?? '', user);
  }
}

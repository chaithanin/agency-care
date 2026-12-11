import { Controller, Get, Param, Query } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { AgencyRequestsService } from './agency-requests.service';

/**
 * Agency Requests and Agency Approvals, read as one (owner, 2026-12-10). Read-only: approving,
 * sending back and moving a request on stay on each kind's own routes.
 *
 * No role list: everybody signed in gets the rows of the shared rule - a manager all of them,
 * anybody else the requests about an agency in their sight, and the ones they made or must answer
 * (agency-requests.rules.ts `inSight`).
 */
@Controller('agency-requests')
export class AgencyRequestsController {
  constructor(private readonly svc: AgencyRequestsService) {}

  /**
   * `status` open (default) | closed | all; `q` searches the requests' own fields and their
   * history; `from` / `to` are yyyy-mm-dd Bangkok days on when it was made; `kind` keeps one kind.
   */
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('kind') kind?: string,
  ) {
    return this.svc.list(user, { status, q, from, to, kind });
  }

  /** One request and the timeline of who did what and when. */
  @Get(':kind/:id/activity')
  activity(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.activity(user, kind, id);
  }
}

import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { ADMIN_ROLES } from '../common/role-access';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { AgencyRequestsService } from './agency-requests.service';
import { AgencyRequestTypesService } from './agency-request-types.service';

/**
 * Agency Requests and Agency Approvals, read as one (owner, 2026-12-10). Read-only: approving,
 * sending back and moving a request on stay on each kind's own routes.
 *
 * No role list: everybody signed in gets the rows of the shared rule - a manager all of them,
 * anybody else the requests about an agency in their sight, and the ones they made or must answer
 * (agency-requests.rules.ts `inSight`).
 *
 * The request types (owner, 2026-12-15) are read by everybody, for the form; only a manager adds
 * or retires one (agency-request-types.rules.ts).
 */
@Controller('agency-requests')
export class AgencyRequestsController {
  constructor(private readonly svc: AgencyRequestsService, private readonly types: AgencyRequestTypesService) {}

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

  /** Every request type, in use first, and whether this person may add and retire them. */
  @Get('types')
  listTypes(@CurrentUser() user: RequestUser) {
    return this.types.list(user);
  }

  /** Add a type: `{ name }`. Managers only; checked again in the service. */
  @Roles(...ADMIN_ROLES)
  @Post('types')
  addType(@CurrentUser() user: RequestUser, @Body() body: { name?: string }) {
    return this.types.add(user, body);
  }

  /** Retire a type or bring it back: `{ retired: true | false }`. Managers only. */
  @Roles(...ADMIN_ROLES)
  @Patch('types/:id')
  setTypeRetired(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { retired?: boolean }) {
    return this.types.setRetired(user, id, body?.retired);
  }

  /** One request and the timeline of who did what and when. */
  @Get(':kind/:id/activity')
  activity(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.activity(user, kind, id);
  }
}

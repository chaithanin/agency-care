import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { LedgerQuery, WorkLedgerService } from './work-ledger.service';

/**
 * The shared record of the sales team's work, for Seller Report Performance and Agency Performance.
 * Everyone who works here may open it and sees the people they may see (WorkLedgerService.scopeOf);
 * never an external agency login, because it names customers, sellers and money.
 */
@Controller('work-ledger')
@UseGuards(InternalOnlyGuard)
@InternalSection('Sales reports')
export class WorkLedgerController {
  constructor(private readonly service: WorkLedgerService) {}

  @Get('sellers')
  sellers(@CurrentUser() user: RequestUser, @Query() q: LedgerQuery) {
    return this.service.sellers(user, pick(q));
  }

  @Get('agencies')
  agencies(@CurrentUser() user: RequestUser, @Query() q: LedgerQuery) {
    return this.service.agencies(user, pick(q));
  }

  /** `?kind=call_agency,text_agency&employeeId=&agencyId=&search=&skip=` */
  @Get('items')
  items(
    @CurrentUser() user: RequestUser, @Query() q: LedgerQuery,
    @Query('kind') kind?: string, @Query('search') search?: string, @Query('skip') skip?: string,
    @Query('agenciesOnly') agenciesOnly?: string, @Query('report') report?: string,
  ) {
    return this.service.items(user, { ...pick(q), kind, search, skip, agenciesOnly, report });
  }
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const pick = (q: LedgerQuery): LedgerQuery => ({
  from: text(q?.from), to: text(q?.to), employeeId: text(q?.employeeId), agencyId: text(q?.agencyId), teamId: text(q?.teamId),
});

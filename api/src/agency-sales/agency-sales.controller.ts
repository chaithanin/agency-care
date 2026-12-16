import { Body, Controller, Delete, Get, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { AgencySalesService } from './agency-sales.service';

type UploadedMango = { buffer?: Buffer; originalname?: string };
const upload = FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

/**
 * Agency Sales - the Mango sales report by agency (owner, 2026-11-20).
 *
 * Managers and admins only, reading and uploading alike (owner): every row carries a contract
 * price, the amount paid and the customer's name.
 */
@Controller('agency-sales')
@Roles('manager', 'super_admin', 'admin')
export class AgencySalesController {
  constructor(private service: AgencySalesService) {}

  @Get()
  summary(@Query('project') project?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('q') q?: string) {
    return this.service.summary({ project, from, to, q });
  }

  /** `?agent=` picks one line ('' = no agency in Mango); without it, every booking showing. */
  @Get('rows')
  rows(@Query('agent') agent?: string, @Query('project') project?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('q') q?: string) {
    return this.service.rows(agent, { project, from, to, q });
  }

  /**
   * Commission worked out from the Mango sales: Price by contract × the agency's rate (owner,
   * 2026-12-11). The Commissions page's "From Mango sales" view. Read only. `by`: contract (the
   * default), book or transfer - which of Mango's dates a booking is counted on. `agencyId`: a
   * register agency, `needs_link`, `no_type` or `direct`.
   */
  @Get('commission')
  commission(
    @Query('by') by?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('project') project?: string,
    @Query('agencyId') agencyId?: string,
    @Query('q') q?: string,
  ) {
    return this.service.commission({ by, from, to, project, agencyId, q });
  }

  @Get('imports')
  imports() {
    return this.service.imports();
  }

  /** Reads the file and says what it would change. Writes nothing. */
  @Post('preview')
  @UseInterceptors(upload)
  preview(@UploadedFile() file?: UploadedMango) {
    return this.service.preview(file);
  }

  @Post('upload')
  @UseInterceptors(upload)
  uploadReport(@UploadedFile() file: UploadedMango | undefined, @CurrentUser() user: RequestUser) {
    return this.service.upload(file, user);
  }

  @Delete('imports/:id')
  removeImport(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.service.removeImport(id, user?.id);
  }

  /** One register agency's Mango sales, for its own page. */
  @Get('agency/:agencyId')
  forAgency(@Param('agencyId') agencyId: string) {
    return this.service.forAgency(agencyId);
  }

  /** Every booking of one customer (`?name=` as Mango prints it), and their Agency Care record. */
  @Get('customer')
  customer(@Query('name') name?: string) {
    return this.service.customer(name ?? '');
  }

  /** Link a Mango agent to a register agency by hand. */
  @Post('links')
  setLink(@Body() body: { agentCode?: string; agencyId?: string }, @CurrentUser() user: RequestUser) {
    return this.service.setLink(body?.agentCode ?? '', body?.agencyId ?? '', user);
  }

  @Delete('links')
  removeLink(@Query('agent') agent?: string, @CurrentUser() user?: RequestUser) {
    return this.service.removeLink(agent ?? '', user?.id);
  }

  /** What the register update would change. Writes nothing. */
  @Post('register/preview')
  registerPreview() {
    return this.service.registerPreview();
  }

  @Post('register/apply')
  registerApply(@CurrentUser() user: RequestUser) {
    return this.service.registerApply(user);
  }

  /** How many Mango customers would be created or linked. Writes nothing. */
  @Post('customers/preview')
  customersPreview() {
    return this.service.customersPreview();
  }

  @Post('customers/apply')
  customersApply(@CurrentUser() user: RequestUser) {
    return this.service.customersApply(user);
  }
}

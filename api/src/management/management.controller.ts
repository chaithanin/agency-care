import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ManagementService } from './management.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('management')
export class ManagementController {
  constructor(private readonly svc: ManagementService) {}

  @Get('categories')
  categories() { return this.svc.categories(); }

  @Get('dashboard')
  @Roles('admin', 'manager', 'super_admin', 'closer')
  dashboard() { return this.svc.dashboard(); }

  @Get('team')
  @Roles('admin', 'manager', 'super_admin', 'closer')
  team() { return this.svc.team(); }

  @Get('tasks')
  list(@CurrentUser() user: RequestUser, @Query('filter') filter?: string, @Query('search') search?: string) {
    return this.svc.list(user, filter ?? 'all', search ?? '');
  }

  @Get('my-tasks')
  myTasks(@CurrentUser() user: RequestUser) { return this.svc.myTasks(user); }

  @Get('tasks/:id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.get(user, id); }

  @Post('tasks')
  assign(@CurrentUser() user: RequestUser, @Body() body: any) { return this.svc.assign(user, body); }

  @Post('tasks/:id/start')
  start(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.start(user, id); }

  @Post('tasks/:id/waiting')
  waiting(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) { return this.svc.setWaiting(user, id, body?.reason); }

  @Post('tasks/:id/submit')
  submit(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.submit(user, id); }

  @Post('tasks/:id/approve')
  @Roles('admin', 'manager', 'super_admin')
  approve(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.approve(user, id); }

  @Post('tasks/:id/reject')
  @Roles('admin', 'manager', 'super_admin')
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason: string }) {
    return this.svc.reject(user, id, body?.reason);
  }

  @Patch('tasks/:id/checklist')
  checklist(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { index: number }) {
    return this.svc.toggleChecklist(user, id, Number(body?.index));
  }

  @Patch('tasks/:id/report')
  report(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.saveReport(user, id, body ?? {});
  }

  @Patch('tasks/:id/reassign')
  @Roles('admin', 'manager', 'super_admin')
  reassign(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.reassign(user, id, body);
  }
}

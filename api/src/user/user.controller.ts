import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { UserService } from './user.service';
import { CreateUserDto, ResetPasswordDto, UpdateUserDto } from './dto/user.dto';
import { Roles } from '../auth/guards';
import { StorageService } from '../storage/storage.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

// จัดการผู้ใช้ — เฉพาะ admin
// manager added explicitly (2026-11-30) when RolesGuard stopped letting manager through every
// @Roles. What a manager may do to an account is limited in UserService (common/role-assignment.ts).
@Roles('admin', 'manager')
@Controller('users')
export class UserController {
  constructor(
    private service: UserService,
    private storage: StorageService,
  ) {}

  @Get()
  list(@Query('active') active?: string) {
    return this.service.list(active === 'true');
  }

  /**
   * Names only, for a picker — the same shape and the same reasoning as `GET /employees/options`.
   *
   * Found in production logs (2026-10-08): `GET /api/users?limit=200&active=true` refused 8 times
   * from `/my-day`. The class-level `@Roles('admin')` above guards the whole controller, but the
   * pages asking are gated on the client's own `isManager`, which includes roles that are not
   * `admin` — so a manager or closer opening My Day was refused a list of names it only needed to
   * label a dropdown.
   *
   * `@Roles()` (empty) overrides the class-level restriction → any authenticated user. That is the
   * same exposure `/employees/options` already has, and it is deliberately the narrowest thing that
   * answers the question: id and name of active accounts, no email, no role, no status.
   *
   * `role` (2026-10-11) narrows the list, e.g. `?role=sales,closer`. It exists because the pages
   * still being refused fetched the admin-only list above purely to filter it on `u.role` in the
   * browser — Bookings, Price List and the Appointments seller filter. Moving that filter here is
   * what lets them stop asking for the full list. It is a filter only: `role` is still not
   * returned, so what an external agency login can see is unchanged.
   */
  @Get('options')
  @Roles()
  options(
    @CurrentUser() user: RequestUser,
    @Query('role') role?: string,
    @Query('viewable') viewable?: string,
  ) {
    // `?viewable=true` narrows to the people this caller may actually open (common/work-visibility.ts).
    // Opt-in, not the default: the other pickers here choose an assignee or a filter rather than
    // somebody to look at, and narrowing those would take options away that nobody asked to remove.
    return this.service.options(role, viewable === 'true' ? user : undefined);
  }

  // อัปโหลดรูปโปรไฟล์ → เก็บใน GCS (public) แล้วคืน url (ใช้ตอนสร้าง/แก้ user)
  @Post('photo')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadPhoto(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach an image');
    const url = await this.storage.save({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype }, 'user-photos');
    return { url };
  }

  @Post()
  create(@Body() dto: CreateUserDto, @CurrentUser('id') actorId: string) {
    return this.service.create(dto, actorId);
  }

  /** Who has no working profile picture, and what fixes it — read only (2026-11-26). */
  @Get('line-photo-problems')
  linePhotoProblems() {
    return this.service.linePhotoProblems();
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateUserDto, @CurrentUser('id') actorId: string) {
    return this.service.update(id, dto, actorId);
  }

  // ดึงรูปโปรไฟล์จาก LINE ให้ทุกคนที่มี lineUserId (admin)
  @Post('sync-line-photos')
  syncLinePhotos(@CurrentUser('id') actorId: string) {
    return this.service.syncLinePhotos(actorId);
  }

  @Post(':id/reset-password')
  resetPassword(@Param('id') id: string, @Body() dto: ResetPasswordDto, @CurrentUser('id') actorId: string) {
    return this.service.resetPassword(id, dto, actorId);
  }

  @Delete(':id')
  delete(@Param('id') id: string, @CurrentUser('id') actorId: string) {
    return this.service.delete(id, actorId);
  }
}

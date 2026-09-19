import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { UserService } from './user.service';
import { CreateUserDto, ResetPasswordDto, UpdateUserDto } from './dto/user.dto';
import { Roles } from '../auth/guards';
import { StorageService } from '../storage/storage.service';
import { CurrentUser } from '../common/current-user.decorator';

// จัดการผู้ใช้ — เฉพาะ admin
@Roles('admin')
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

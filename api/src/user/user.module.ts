import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [UserController],
  providers: [UserService],
  // the one staff page (People) saves login fields through UserService — one writer for email/role rules
  exports: [UserService],
})
export class UserModule {}

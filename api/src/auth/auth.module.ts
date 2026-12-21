import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { APP_GUARD } from '@nestjs/core';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './jwt.strategy';
import { JwtAuthGuard, RolesGuard } from './guards';
import { ExternalAccessGuard } from '../common/external-access.guard';
import { LineRichMenuModule } from '../line-rich-menu/line-rich-menu.module';

@Module({
  imports: [PassportModule, JwtModule.register({}), LineRichMenuModule],
  controllers: [AuthController],
  exports: [AuthService],
  providers: [
    AuthService,
    JwtStrategy,
    // ป้องกันทุก route โดย default (ยกเว้น @Public)
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Default Deny for agency accounts — after JwtAuthGuard so req.user exists. Report-only unless
    // EXTERNAL_GUARD_ENFORCE=1 (see common/external-access.guard.ts).
    { provide: APP_GUARD, useClass: ExternalAccessGuard },
  ],
})
export class AuthModule {}

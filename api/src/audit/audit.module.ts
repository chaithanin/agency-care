import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';

// @Global → inject AuditService ได้ทุก service โดยไม่ต้อง import module ซ้ำ
@Global()
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}

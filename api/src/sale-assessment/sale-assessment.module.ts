import { Module } from '@nestjs/common';
import { SaleAssessmentController } from './sale-assessment.controller';
import { SaleAssessmentService } from './sale-assessment.service';

/** AuditService comes from the @Global AuditModule, so it is not imported here. */
@Module({
  controllers: [SaleAssessmentController],
  providers: [SaleAssessmentService],
  exports: [SaleAssessmentService],
})
export class SaleAssessmentModule {}

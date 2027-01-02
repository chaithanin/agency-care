import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { IMMUTABLE_CACHE_CONTROL, isImmutableAsset } from './common/immutable-assets';
import { AppController } from './app.controller';
import { CspReportController } from './common/csp-report.controller';
import { PrismaModule } from './prisma/prisma.module';
import { AuditModule } from './audit/audit.module';
import { RealtimeModule } from './realtime/realtime.module';
import { StorageModule } from './storage/storage.module';
import { AuthModule } from './auth/auth.module';
import { EmployeeModule } from './employee/employee.module';
import { AgencyModule } from './agency/agency.module';
import { AssignmentModule } from './assignment/assignment.module';
import { VisitModule } from './visit/visit.module';
import { PosmModule } from './posm/posm.module';
import { ProductModule } from './product/product.module';
import { SalesModule } from './sales/sales.module';
import { KpiModule } from './kpi/kpi.module';
import { NotificationModule } from './notification/notification.module';
import { ModelModule } from './model/model.module';
import { RouteModule } from './route/route.module';
import { AutoAssignModule } from './autoassign/autoassign.module';
import { ConversationLogModule } from './conversation-log/conversation-log.module';
import { ActivityConversationModule } from './activity-conversation/activity-conversation.module';
import { HelpRequestModule } from './help-request/help-request.module';
import { AnnouncementModule } from './announcement/announcement.module';
import { EventsModule } from './events/events.module';
import { IntegrationModule } from './integration/integration.module';
import { PromotionModule } from './promotion/promotion.module';
import { RegulationModule } from './regulation/regulation.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { SchedulingModule } from './scheduling/scheduling.module';
import { UserModule } from './user/user.module';
import { TaskModule } from './task/task.module';
import { AssignmentPlanModule } from './assignment-plan/assignment-plan.module';
import { ReportModule } from './report/report.module';
import { FollowupModule } from './followup/followup.module';
import { NotificationsModule } from './notifications/notifications.module';
import { LeaveModule } from './leave/leave.module';
import { PrModule } from './pr/pr.module';
import { DocsModule } from './docs/docs.module';
import { MasterDataModule } from './master-data/master-data.module';
import { ApprovalsModule } from './approvals/approvals.module';
import { TrainingModule } from './training/training.module';
import { EvaluationsModule } from './evaluations/evaluations.module';
import { ExpensesModule } from './expenses/expenses.module';
import { AttachmentsModule } from './attachments/attachments.module';
import { AgencyScoresModule } from './agency-scores/agency-scores.module';
import { BroadcastModule } from './broadcast/broadcast.module';
import { AuditLogsModule } from './audit-logs/audit-logs.module';
import { AppointmentModule } from './appointment/appointment.module';
import { AiRiskModule } from './ai-risk/ai-risk.module';
import { AiForecastModule } from './ai-forecast/ai-forecast.module';
import { AiHealthModule } from './ai-health/ai-health.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { AgencyOnboardingModule } from './agency-onboarding/agency-onboarding.module';
import { HoldingModule } from './holding/holding.module';
import { AgencySalesModule } from './agency-sales/agency-sales.module';
import { MangoCommissionModule } from './mango-commission/mango-commission.module';
import { OmnichannelModule } from './omnichannel/omnichannel.module';
import { NotificationOutboxModule } from './notification-outbox/outbox.module';
import { LineRichMenuModule } from './line-rich-menu/line-rich-menu.module';
import { PaymentsModule } from './payments/payments.module';
import { CommissionModule } from './commission/commission.module';
import { TrainingTestModule } from './training-test/training-test.module';
import { PromotionMessageModule } from './promotion-message/message.module';
import { QuotaModule } from './selling-quota/quota.module';
import { ConstructionModule } from './construction/construction.module';
import { InventoryModule } from './inventory/inventory.module';
import { DistributionModule } from './distribution/distribution.module';
import { ProjectModule } from './project/project.module';
import { AgencyMatrixModule } from './agency-matrix/agency-matrix.module';
import { AgencyPromotionModule } from './agency-promotion/agency-promotion.module';
import { RespondIoModule } from './respondio/respondio.module';
import { LineContactModule } from './line-contact/line-contact.module';
import { PeopleModule } from './people/people.module';
import { AgencyTransferModule } from './agency-transfer/agency-transfer.module';
import { StaffScheduleModule } from './staff-schedule/staff-schedule.module';
import { AutomationModule } from './automation/automation.module';
import { AdvertisingModule } from './advertising/advertising.module';
import { MaterialRequestModule } from './material-request/material-request.module';
import { AgencyRequestsModule } from './agency-requests/agency-requests.module';
import { LocationModule } from './location/location.module';
import { BookingModule } from './booking/booking.module';
import { DealsModule } from './deals/deals.module';
import { OnlineFollowUpModule } from './deals/online-follow-up.module';
import { ViewingJourneyModule } from './viewing-journey/viewing-journey.module';
import { UnitHoldModule } from './deals/unit-hold.module';
import { Crm360Module } from './crm360/crm360.module';
import { ManagerReportModule } from './manager-report/manager-report.module';
import { SalesHoldingModule } from './sales-holding/sales-holding.module';
import { WorkLedgerModule } from './work-ledger/work-ledger.module';
import { IntelligenceModule } from './intelligence/intelligence.module';
import { AcquisitionModule } from './acquisition/acquisition.module';
import { DepositsModule } from './deposits/deposits.module';
import { VenioModule } from './venio/venio.module';
import { GoFiveModule } from './gofive/gofive.module';
import { CalendarModule } from './calendar/calendar.module';
import { WorkflowModule } from './workflow/workflow.module';
import { PushModule } from './push/push.module';
import { RingHoursModule } from './ring-hours/ring-hours.module';
import { NotificationGateModule } from './notification-gate/notification-gate.module';
import { WorkVisibilityModule } from './common/work-visibility.module';
import { CustomerLeadModule } from './customer-lead/customer-lead.module';
import { HomeModule } from './home/home.module';
import { OfficeVisitModule } from './office-visit/office-visit.module';
import { MangoModule } from './integrations/mango/mango.module';
import { MangoReModule } from './integrations/mango-re/mango-re.module';
import { SaleAssessmentModule } from './sale-assessment/sale-assessment.module';
import { CallingModule } from './calling/calling.module';
import { SearchModule } from './search/search.module';
import { SocialModule } from './social/social.module';
import { AgencyLocationModule } from './agency-location/agency-location.module';
import { InsightsModule } from './insights/insights.module';
import { UnitRequestModule } from './unit-request/unit-request.module';
import { DailyComplianceModule } from './daily-compliance/daily-compliance.module';
import { ManagementModule } from './management/management.module';
import { CompanyDocumentsModule } from './company-documents/company-documents.module';
import { MeetingsModule } from './meetings/meetings.module';
import { LegacyModule } from './legacy/legacy.module';
import { BookingIntegrationModule } from './integrations/booking/booking-integration.module';
import { SalesSupportModule } from './sales-support/sales-support.module';
import { BookingSyncModule } from './booking-sync/booking-sync.module';
import { MaterialRequisitionModule } from './material-requisition/requisition.module';
import { TagModule } from './tag/tag.module';
import { ChatModule } from './chat/chat.module';
import { RecordChatModule } from './record-chat/record-chat.module';
import { DataNoticeModule } from './data-notice/data-notice.module';
import { AssistantModule } from './assistant/assistant.module';
import { SearchAgentModule } from './search-agent/search-agent.module';
import { MarketingReportModule } from './marketing-report/marketing-report.module';
import { ZohoModule } from './integrations/zoho/zoho.module';
import { OnlineSaleModule } from './online-sale/online-sale.module';
import { InboxModule } from './inbox/inbox.module';
import { LineAccountModule } from './line-account/line-account.module';
import { MetaModule } from './integrations/meta/meta.module';
import { MarketingCenterModule } from './marketing-center/marketing-center.module';
import { SocialCenterModule } from './social-center/social-center.module';
import { MarketingContentModule } from './marketing-content/marketing-content.module';
import { SeoRankingModule } from './seo-ranking/seo-ranking.module';
import { MarketingChatModule } from './marketing-chat/marketing-chat.module';
import { PageVisitsModule } from './page-visits/page-visits.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    // rate limit: 100 req/นาที ต่อ IP (login เข้มกว่าใน controller)
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]),
    // เสิร์ฟรูปที่อัปโหลด (check-in photos) ที่ /uploads
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), process.env.UPLOAD_DIR || 'uploads'),
      serveRoot: '/uploads',
    }),
    // เสิร์ฟ web build (production) จากโฟลเดอร์ public — ยกเว้น /api
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'public'),
      exclude: ['/api/{*path}'], // path-to-regexp v8 syntax (เดิม '/api*' พังใน v8)
      serveStaticOptions: {
        /**
         * A content-hashed file names its own contents, so it can be cached for a year. Everything
         * else — index.html above all — keeps the current `max-age=0` and revalidates, which is
         * what lets a new build take effect immediately. See common/immutable-assets.ts for why
         * this keys on the hash and not on the directory.
         */
        setHeaders: (res, path) => {
          if (isImmutableAsset(path)) res.setHeader('Cache-Control', IMMUTABLE_CACHE_CONTROL);
        },
      },
    }),
    PrismaModule,
    AuditModule,
    RealtimeModule,
    StorageModule,
    AuthModule,
    EmployeeModule,
    AgencyModule,
    AgencyPromotionModule,
    RespondIoModule,
    LineContactModule,
    IntegrationModule,
    AssignmentModule,
    VisitModule,
    PosmModule,
    ProductModule,
    SalesModule,
    KpiModule,
    NotificationModule,
    DailyComplianceModule,
    ManagementModule,
    // Management page: Company Documents and Meetings (owner, 2026-11-30)
    CompanyDocumentsModule,
    MeetingsModule,
    LegacyModule,
    ModelModule,
    RouteModule,
    AutoAssignModule,
    ConversationLogModule,
    ActivityConversationModule,
    HelpRequestModule,
    AnnouncementModule,
    EventsModule,
    PromotionModule,
    RegulationModule,
    AnalyticsModule,
    DashboardModule,
    SchedulingModule,
    UserModule,
    TaskModule,
    AssignmentPlanModule,
    ReportModule,
    FollowupModule,
    NotificationsModule,
    LeaveModule,
    PrModule,
    DocsModule,
    MasterDataModule,
    ApprovalsModule,
    TrainingModule,
    EvaluationsModule,
    ExpensesModule,
    AttachmentsModule,
    AgencyScoresModule,
    BroadcastModule,
    AuditLogsModule,
    AppointmentModule,
    AiRiskModule,
    AiForecastModule,
    AiHealthModule,
    OnboardingModule,
    AgencyOnboardingModule,
    HoldingModule,
    AgencySalesModule,
    MangoCommissionModule,
    OmnichannelModule,
    NotificationOutboxModule,
    LineRichMenuModule,
    PaymentsModule,
    CommissionModule,
    TrainingTestModule,
    PromotionMessageModule,
    QuotaModule,
    ConstructionModule,
    InventoryModule,
    DistributionModule,
    ProjectModule,
    AgencyMatrixModule,
    PeopleModule,
    AgencyTransferModule,
    StaffScheduleModule,
    AutomationModule,
    AdvertisingModule,
    MaterialRequestModule,
    // Agency Requests and Agency Approvals as one list, with each request's activity (2026-12-10)
    AgencyRequestsModule,
    LocationModule,
    BookingModule,
    UnitHoldModule,
    DealsModule,
    OnlineFollowUpModule,
    ViewingJourneyModule, // after-viewing journey + per-seller / per-agency pipeline (owner, 2026-12-15, #32)
    Crm360Module,
    ManagerReportModule,
    SalesHoldingModule, // Reports › Sales › Sales & Holding (owner, 2027-01-02)
    WorkLedgerModule,
    IntelligenceModule, // Management Dashboard (owner, 2026-12-24)
    AcquisitionModule,
    DepositsModule,
    VenioModule,
    GoFiveModule,
    CalendarModule,
    WorkflowModule,
    PushModule,
    RingHoursModule, // @Global - ringing hours: may this person be rung now? (2027-01-02)
    NotificationGateModule, // @Global — every sender asks the same on/off switches
    WorkVisibilityModule, // @Global — every gate asks the same "whose work may I see"
    CustomerLeadModule,
    HomeModule,
    OfficeVisitModule,
    MangoModule,
    MangoReModule,
    SaleAssessmentModule,
    CallingModule,
    SearchModule,
    AssistantModule,
    SearchAgentModule,
    MarketingReportModule,
    ZohoModule,
    OnlineSaleModule,
    InboxModule,
    LineAccountModule,
    MetaModule,
    MarketingCenterModule,
    SocialCenterModule,
    // Marketing Content Planner (owner, 2026-12-30): marketing staff and managers
    MarketingContentModule,
    // SEO keyword ranking report (owner, 2026-12-31): marketing staff and managers
    SeoRankingModule,
    MarketingChatModule,
    // Page visits (owner, 2027-01-02): who opened which page, for the Activities window
    PageVisitsModule,
    SocialModule,
    AgencyLocationModule,
    InsightsModule,
    UnitRequestModule,
    BookingIntegrationModule,
    SalesSupportModule,
    BookingSyncModule,
    MaterialRequisitionModule,
    TagModule,
    ChatModule,
    RecordChatModule,
    DataNoticeModule, // the daily data-property warning (2026-12-10)
  ],
  controllers: [AppController, CspReportController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}

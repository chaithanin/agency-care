# Database — Agency Care Enterprise

**PostgreSQL** (Cloud SQL) via **Prisma** — **127 models**. Schema: `api/prisma/schema.prisma`.

## Migration strategy (important)

**Not** `prisma migrate`. Migrations are **idempotent inline SQL** in `api/src/prisma/prisma.service.ts` → `applyPendingMigrations()`, executed on every startup. Adding a column requires BOTH a `schema.prisma` field AND `ALTER TABLE … ADD COLUMN IF NOT EXISTS`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Id & naming conventions

- Ids are `cuid()` strings. Column names are `snake_case` via `@map`; models are `PascalCase`.
- **Employee vs User**: `User` = auth identity; `Employee` = org/assignment identity, linked by `Employee.userId`. Assignment arrays (`CustomerLead.ownerIds`/`closerIds`) hold **Employee ids**; deal `saleId`/`closerId` hold **User ids**. Bridge explicitly.
- Scalar-list assignment fields use Postgres arrays (`String[]`), queried with Prisma `has`/`hasSome`.

## Models by domain

### People & Org
`User` · `Employee` · `Team` · `Department` · `JobPosition` · `Region` · `WorkZone` · `Branch` · `StaffSchedule` · `DailySchedule` · `DailyScheduleItem` · `WorkCalendar` · `LeaveRequest` · `EmployeeHoliday` · `TrainingRecord` · `EmployeeEvaluation` · `KpiTarget` · `MonthlyPlan`

### Agencies
`Agency` · `AgencyStaff` · `AgencyAssignment` · `AgencyActivityMark` · `AgencyScore` · `AgencyCommission` · `AgencyDeposit` · `AgencyTransferRequest` · `AgencyOnboarding` · `AgencyLocationHistory` · `AgencyLead` · `LeadContact` · `LeadAppointmentEntry` · `LeadSiteVisit` · `LeadMarketingItem` · `AssignmentPlan` · `PlanVersion` · `PlanVersionItem`

### Leads & Customers
`CustomerLead` · `CustomerRecord` · `CustomerDuplicateOverride` · `ConversationLog` · `ConversationLogVersion` · `ActivityConversation` · `FollowUpTask` · `ImportBatch`

### Deals / Sales
`Booking` _(= a Deal)_ · `DealStage` · `DealTimeline` · `DealsSetting` · `UnitRequest` · `Unit` · `UnitPriceHistory` · `Project` · `Product` · `Model` · `ModelTransaction` · `PosmItem` · `PosmTransaction` · `SalesActivity` · `ExpenseReport` · `PriceListFile` · `AgencyDeposit` · `DepositTransaction` · `PurchaseRequest` · `PrItem` · `PrActivity` · `PrChecklist` · `PrComment` · `PrAttachment` · `PrSequence`

### Field Work
`VisitPlan` · `VisitCheckin` · `VisitPhoto` · `VisitWorkPhoto` · `VisitReport` · `OfficeVisit` · `Appointment` · `ApptAttachment` · `MeetingReport` · `SalesActivity` · `Location` · `CalendarEvent` · `CalendarEventColor` · `CalendarEventVersion` · `CalendarFilter` · `CalendarAuditLog` · `DailyPlanningComplianceSetting`

### Content & Requests
`Promotion` · `PromotionRead` · `Announcement` · `AnnouncementRead` · `AnnouncementInteraction` · `Regulation` · `RegulationVersion` · `RegulationAck` · `HelpRequest` · `HelpRequestEvent` · `AdvertisingRequest` · `AdvertisingEntry` · `DocumentRecord` · `DocRow` · `DocVersion` · `DocSignature` · `DocAuditLog` · `MasterData`

### Communication
`CallHistory` · `Broadcast` · `BroadcastRecipient` · `BroadcastTemplate` · `BroadcastLog` · `NotificationLog` · `NotificationSetting` · `NotificationTemplate` · `InAppNotification` · `PushSubscription`

### Platform / Integrations / Automation
`WorkflowTemplate` · `WorkflowInstance` · `WorkflowEvent` · `ApprovalRule` · `ApprovalRequest` · `Task` · `AuditLog` · `CtnInbox` · `CtnOutbox` · `VenioDeal` · `GoFiveAppointment` · `GoFiveCustomer` · `GoFiveOrder` · `GoFiveProduct` · `GoFiveSyncLog`

## Key relationships

- `Booking.leadId → CustomerLead.id` — links a Deal to its Lead (drives Lead Status + multi-assignee visibility). No Prisma relation object; join by id.
- `CustomerLead.ownerIds[] / closerIds[]` → `Employee.id[]` — the many-to-many assignment (a lead can have several Sales/Closers).
- `Employee.userId → User.id` — the auth↔org bridge; `Employee.lineUserId` for LINE push.
- `Agency.id` referenced across activities, deals, deposits, transfers.
- `VisitPlan → VisitCheckin → VisitPhoto/VisitReport` — the field-visit chain.

## Notable fields (recent)

- `CustomerLead.title` (Mr./Mrs./Miss/Mx.), `ownerIds`, `closerIds`, `reportStatus`.
- `Booking` deal fields: `dealName`, `closerId`, `unitCount`, `labels`, `probability`, `stageChangedAt`, `deletedAt` (soft-delete), `venioDealNo`.
- `Promotion`: `endDate` **nullable** (until-further-notice) + free-text `promoDetails/paymentTerms/priceInclusions/sellingPoints/keyMessage/salesScript/artworkCopy`.
- `CallHistory`: `direction`, `contactName`, `deviceName`, `provider`, `externalCallId` (unique), AI fields (`summary/keyPoints/…`).

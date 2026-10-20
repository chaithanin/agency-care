# Agency Care — Internal Employee Chat
## Scope and implementation requirements

Status: Phase 1 specification / implementation branch  
Branch: `feat/internal-employee-chat`  
Application: Agency Care  
Repository stack: NestJS 10, Prisma 5, PostgreSQL, React 18, MUI 6, Vite, Socket.IO, JWT access/refresh authentication.

## 1. Objective
Add secure employee-to-employee messaging inside Agency Care. Reuse the existing user accounts, authentication, roles, frontend design system, API conventions, and Socket.IO infrastructure. This is an internal collaboration feature, not a replacement for customer/lead conversations.

## 2. Phase 1 features
- Direct messages between active Agency Care users.
- Group conversations with name, avatar/icon, description, creator, members, and group admins.
- Conversation list sorted by latest activity; unread count and last-message preview.
- Real-time message delivery and conversation updates through authenticated Socket.IO.
- Message history with cursor-based pagination.
- Text messages, emoji, reply-to-message, edit own recent messages (configurable policy), and soft-delete with an audit event.
- Read state / last-read cursor per member; delivery/read indicators.
- Search conversations and message text, limited to conversations the requesting user belongs to.
- Typing indicator and online/last-seen presence, with privacy-conscious last-seen settings.
- File/image attachments with type and size validation, private storage, and authenticated download.
- Notification center integration for new messages; per-conversation mute setting.
- Responsive desktop and mobile layout; English UI labels to match the current application.
- Admin moderation/audit capabilities limited to explicitly authorized roles; no default access to private message contents.

## 3. Out of scope for initial release
- External/customer messaging, public channels, voice/video calls, message translation, bots, end-to-end encryption, and full LINE/WhatsApp synchronization.
- No changes to Mango ERP master data or existing lead/customer conversation records.
- No deployment to production without a separate review and explicit release step.

## 4. UX / navigation
Add a Chat entry to the existing authenticated application navigation, with unread badge.
Main view:
- Left pane: search, Direct Messages, Groups, recent conversations, unread markers.
- Center pane: conversation header, member list/group details, message timeline, reply context, composer, attachment action, send action.
- Optional right drawer: conversation members and shared files.
- Empty state with “Start a conversation”.
- Loading, offline/reconnecting, permission-denied, attachment-failure, and empty-search states.
- Preserve the app's existing route guards, theme, responsive behavior, and component conventions.

Suggested route: `/chat`; conversation deep link: `/chat/:conversationId`. Confirm routing conventions in the existing frontend before wiring.

## 5. Authorization and security
- Require a valid existing Agency Care JWT for all REST and Socket.IO operations.
- Derive sender identity from the verified JWT; never accept sender/user ID as authoritative from the client.
- Validate membership server-side on every read, send, edit, delete, search, read-receipt, and attachment operation.
- A user may only list/read conversations they belong to. Group membership changes require group-admin/creator authority, with defined rules for removing members and leaving groups.
- Enforce active-account checks and existing role/permission conventions.
- Validate and normalize message text; enforce payload limits and rate limits.
- Attachments: allowlist MIME/extensions, verify actual content where possible, enforce size limits, generate opaque storage keys, prevent path traversal, and serve only after authorization. Do not expose public bucket URLs.
- Do not log message bodies, access tokens, refresh tokens, or attachment contents.
- Escape/render user-generated text safely; no raw HTML.
- Keep auditable metadata for membership changes and message edits/deletes.
- Avoid exposing private-message contents to admins unless an explicit, documented permission and business policy authorizes it.
- Do not store authentication credentials in chat tables.
- Add tests for cross-user and cross-group access denial.

## 6. Data model proposal
Adapt names/relations to the existing Prisma schema before migration; do not duplicate the existing User model.

### ChatConversation
- id (UUID/cuid), type (DIRECT | GROUP), title nullable, avatarKey nullable
- createdById -> existing User
- createdAt, updatedAt, lastMessageAt nullable, archivedAt nullable

### ChatMember
- id, conversationId, userId
- role (MEMBER | GROUP_ADMIN)
- joinedAt, leftAt nullable
- lastReadMessageId nullable, lastReadAt nullable
- mutedUntil nullable, notificationEnabled
- unique active membership constraint as supported by current schema/database strategy
- indexes on userId + conversationId and conversationId + joinedAt

### ChatMessage
- id, conversationId, senderId -> existing User
- body text, type (TEXT | SYSTEM | FILE)
- replyToMessageId nullable
- createdAt, updatedAt nullable, deletedAt nullable
- clientRequestId nullable for idempotent retry; unique per sender where supported
- index on conversationId + createdAt + id

### ChatAttachment
- id, messageId, originalName, storageKey, mimeType, sizeBytes, createdAt
- never store a public URL or file bytes in the message row

### ChatMessageReaction (optional Phase 1.1)
- id, messageId, userId, emoji, createdAt
- unique messageId + userId + emoji

Use database constraints for referential integrity and indexes for conversation list, history pagination, and unread calculations. Consider soft deletion and retention requirements before migration.

## 7. API proposal
Use existing API prefix, DTO validation, guards, error format, and Swagger conventions.

- GET `/chat/conversations?cursor=&limit=`
- POST `/chat/conversations/direct` with targetUserId (return existing direct conversation if already present)
- POST `/chat/conversations/group`
- GET `/chat/conversations/:id/messages?cursor=&limit=`
- POST `/chat/conversations/:id/messages` with body, optional replyToMessageId, clientRequestId
- PATCH `/chat/messages/:id` for permitted edits
- DELETE `/chat/messages/:id` for permitted soft-delete
- POST `/chat/conversations/:id/read` with lastReadMessageId
- GET `/chat/users?search=` to find active employees, returning only necessary profile fields
- POST/PATCH/DELETE member endpoints for group administration
- POST `/chat/messages/:id/attachments` or existing upload flow; download must authorize membership

All endpoints must enforce authentication, authorization, validation, pagination caps, and safe error responses. Adjust paths to established API conventions after reviewing modules.

## 8. Socket.IO event proposal
Use the existing Socket.IO gateway/server where feasible; do not create a second unauthenticated socket server.

Client -> server:
- `chat:conversation:join` (membership checked server-side)
- `chat:message:send` (persist via the same service/business rules as REST)
- `chat:message:read`
- `chat:typing:start` / `chat:typing:stop`

Server -> client:
- `chat:message:new`
- `chat:message:updated`
- `chat:message:deleted`
- `chat:conversation:updated`
- `chat:unread:updated`
- `chat:typing`
- `chat:presence`

Authenticate the socket handshake using the established JWT strategy. Join rooms only after checking current membership. Persist messages before broadcasting; clients must recover missed messages through REST after reconnect. Do not rely on in-memory state for durable messages or unread counts. Cloud Run currently uses a single instance for existing in-process Socket.IO behavior; document this deployment constraint and plan a shared adapter before horizontal scaling.

## 9. Implementation plan
1. Inspect existing Prisma User schema, auth guards/JWT strategy, Socket.IO gateway, notification service, frontend navigation/router, and upload/storage services.
2. Finalize schema against current conventions and implement service-level membership authorization.
3. Add Prisma models and migration using the repository's actual migration workflow; inspect production migration behavior before release.
4. Implement REST endpoints and DTOs with unit/integration tests.
5. Implement authenticated real-time events using the shared chat service.
6. Build responsive MUI chat screens and navigation/unread badge.
7. Integrate notifications and secure attachment storage.
8. Run lint/build/tests, add migration/rollback notes, review security, and open a pull request. Do not deploy automatically.

## 10. Acceptance criteria
- An authenticated employee can start a direct chat with another active employee and resume it later.
- Group creators/admins can manage members; ordinary members cannot perform admin actions.
- Messages persist across reloads and are delivered live to authorized members.
- A user cannot access another user's private conversation by changing IDs, REST URLs, socket events, search terms, or attachment URLs.
- Unread counts and read markers remain consistent after refresh/reconnect.
- Message history is paginated and bounded; duplicate send retries do not create duplicate messages.
- Invalid/oversized attachments are rejected and files cannot be downloaded by non-members.
- The UI works on desktop and mobile and follows Agency Care's existing visual conventions.
- Existing CRM workflows, lead conversations, authentication, and deployment behavior remain unchanged.
- CI/build/tests pass and production deployment requires explicit approval.

## 11. Operational notes
- Keep message storage in the existing PostgreSQL/Prisma data layer unless inspection shows a compelling reason otherwise.
- Use the existing Google Cloud Storage integration for private attachments if appropriate, with authorization before signed URL generation.
- Avoid adding Redis or new infrastructure for the first implementation unless current scaling requirements demand it.
- Add metrics for message send failures, socket reconnects, attachment failures, and authorization denials without recording message contents.

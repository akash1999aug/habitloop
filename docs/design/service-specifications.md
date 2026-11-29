# HabitLoop – Service Specifications

This document is the implementation contract for every HabitLoop component. The README gives the
architecture overview; this file goes one level deeper (endpoints, tables, keys, events, algorithms).
Shared TypeScript shapes live in `packages/contracts` (DTOs, events, enums) and shared NestJS
infrastructure in `packages/common`.

## 1. Conventions (all NestJS services)

| Concern | Convention |
|---|---|
| Runtime | Node 24, NestJS 12 (ESM), Express 5, TypeScript 6 |
| Routing | Public routes under `/api/<area>/…` (ALB / nginx path routing). `GET /health` (no prefix) for probes. Service-to-service routes under `/internal/…` (never routed by the gateway/ALB, and protected by `x-internal-token`). |
| Auth | Global `AuthGuard` (secure by default). User routes need `Authorization: Bearer <access token>` (RS256, issued by user-service, verified via JWKS). `@Public()` opt-out, `@Roles('ADMIN')`, `@InternalOnly()`. |
| Tenancy | `tenantId` always comes from the verified JWT (`tid`) or – for internal routes / events – from the path / event detail. Never from request bodies. Postgres tables carry `tenant_id` and are protected by Row-Level Security (`TenantDb.run(tenantId, …)` sets `app.tenant_id`). DynamoDB keys of tenant data are prefixed `T#<tenantId>#…`; only the processed-event markers use `EVT#<consumer>#<eventId>`. |
| Validation | `class-validator` DTOs, `whitelist + forbidNonWhitelisted`. |
| Errors | Uniform body `{ statusCode, error, message, requestId, path, timestamp }`. |
| Events | Postgres services stage events in the **transactional outbox** (`OutboxService.add(manager, events)`) inside the same transaction as the state change; the `OutboxRelay` publishes to EventBridge. DynamoDB services publish directly with `EventPublisher`. Events are built with `newEvent()` from contracts. |
| Consuming | Each consuming service has one SQS queue (EventBridge rule target) + DLQ (maxReceiveCount 5). `SqsConsumer.on(detailType, handler)` in `onModuleInit`. Handlers are idempotent (`markProcessed(manager, consumer, eventId)` or recompute-style updates). |
| Docs | Swagger UI `/api/<prefix>/docs`, JSON `/api/<prefix>/docs-json`. Every endpoint has `@ApiOperation`, response type and `@ApiStandardErrors()`. |
| Logs | JSON lines; operational events carry an `event` field (e.g. `auth.login_failed`, `event.processing_failed`, `integration.webhook_signature_invalid`) used by CloudWatch metric filters. |
| Tests | `node --test` on compiled output (`src/__tests__/*.test.ts`). Pure domain logic must be unit tested. |

### 1.1 Ports, data stores, queues

| Component | Port | Data store | SQS queue (consumer) |
|---|---|---|---|
| web (SvelteKit BFF) | 3000 | – | – |
| user-service | 3001 | Postgres `user_db` | – |
| activity-service | 3002 | Postgres `activity_db` | `activity-service-queue` |
| challenge-service | 3003 | Postgres `challenge_db` | `challenge-service-queue` |
| integration-service | 3004 | Postgres `integration_db` | `integration-service-queue` |
| analytics-service | 3005 | DynamoDB `habitloop-analytics` | `analytics-service-queue` |
| recommendation-service | 3006 | DynamoDB `habitloop-recommendations` | `recommendation-service-queue` |
| partner-event-processor (Lambda) | 8080 (Lambda RIE, compose-internal only) | – | invoked by EventBridge |
| eventbridge-local (emulator) | 4010 | – | – |
| gateway (nginx, local ALB) | 8080 | – | – |

### 1.2 Common environment variables

| Variable | Used by | Local value | AWS source |
|---|---|---|---|
| `PORT` | all | see table | task definition |
| `AWS_REGION` | all | `us-east-1` | task definition |
| `AWS_ENDPOINT_URL_EVENTBRIDGE` / `_SQS` / `_DYNAMODB` | all | emulator URLs | unset |
| `EVENT_BUS_NAME` | publishers | `habitloop-events` | task definition |
| `SQS_QUEUE_URL` | consumers | ElasticMQ URL | task definition (queue URL) |
| `JWKS_URL` | all but user | `http://user-service:3001/.well-known/jwks.json` | Service Connect name |
| `INTERNAL_API_TOKEN` | all | `.env` | Secrets Manager |
| `DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD`, `DB_SSL` | Postgres services | compose | Secrets Manager (per-service DB user) |
| `USER_SERVICE_URL`, `ACTIVITY_SERVICE_URL`, `ANALYTICS_SERVICE_URL`, … | callers | `http://<svc>:<port>` | Service Connect names (identical) |
| `JWT_PRIVATE_KEY` | user-service | unset (auto-generated) | Secrets Manager |
| `INTEGRATION_ENCRYPTION_KEY` | integration-service | `.env` | Secrets Manager |
| `DYNAMODB_TABLE`, `DYNAMODB_CREATE_TABLES` | analytics / recommendation | `true` locally | table name / `false` |
| `TRUST_PROXY_HOPS` | all | `1` (nginx gateway) | `2` (CloudFront + ALB) |
| `SWAGGER_ENABLED` | all | `true` | `enable_api_docs` variable (default `true`) |
| `LOG_LEVEL`, `SERVICE_VERSION` | all | `info`, `local` | `info`, image tag |

## 2. Event routing (single source of truth: `infra/events/rules.json`)

`rules.json` is read by the local EventBridge emulator **and** by Terraform (`jsondecode(file(...))`),
so local and cloud routing can never drift.

| Rule | Pattern | Target |
|---|---|---|
| `partner-event-received-to-processor` | source `habitloop.integration`, detail-type `PartnerEventReceived` | Lambda `partner-event-processor` |
| `partner-event-normalized-to-activity` | source `habitloop.integration.processor`, `PartnerEventNormalized` | SQS `activity-service-queue` |
| `partner-event-outcome-to-integration` | source `habitloop.integration.processor`, `PartnerEventNormalized` / `PartnerEventRejected` | SQS `integration-service-queue` |
| `activity-events-to-analytics` | source `habitloop.activity` (all) | SQS `analytics-service-queue` |
| `challenge-events-to-analytics` | source `habitloop.challenge`, `ChallengeCreated` / `ChallengeJoined` / `ChallengeLeft` | SQS `analytics-service-queue` |
| `user-events-to-analytics` | source `habitloop.user`, `UserRegistered` / `UserProfileUpdated` | SQS `analytics-service-queue` |
| `challenge-checkins-to-challenge` | source `habitloop.activity`, `ActivityLogged`, `detail.data.challengeId` exists | SQS `challenge-service-queue` |
| `user-profile-to-challenge` | source `habitloop.user`, `UserProfileUpdated` | SQS `challenge-service-queue` |
| `analytics-updated-to-recommendation` | source `habitloop.analytics`, `AnalyticsUpdated` | SQS `recommendation-service-queue` |
| `activity-lifecycle-to-recommendation` | source `habitloop.activity`, `ActivityScheduleChanged` / `ActivityCompleted` / `ActivityArchived` | SQS `recommendation-service-queue` |
| `all-events-to-cloudwatch` *(AWS only)* | source prefix `habitloop.` | CloudWatch Logs `/aws/events/habitloop` (audit + debugging) |

Queues: every consumer queue has a DLQ named `<service>-dlq`, e.g. `activity-service-dlq` (maxReceiveCount 5, visibility timeout 60s).
Lambda failures (after 2 async retries) go to `partner-event-processor-dlq`.

## 3. User Service (`services/user-service`, port 3001)

Identity and tenancy (flow step 1): registration (create or join a community), sign-in, token issuing, the
member directory and the public signing keys every other service verifies tokens with.

### 3.1 Tables (`user_db`)

| Table | Columns (main) | RLS |
|---|---|---|
| `tenants` | slug (unique), name, join_code | no – read before a tenant is known (sign-in, join) |
| `users` | email (unique per tenant, case-insensitive), password_hash (scrypt), display_name, role `ADMIN`/`MEMBER`, timezone, last_login_at | yes |
| `refresh_tokens` | token_hash (SHA-256), family_id, expires_at, revoked_at, replaced_by | yes |
| `signing_keys` | kid, private PEM, public JWK, active – used when `JWT_PRIVATE_KEY` is not set | no |
| `outbox_events`, `processed_events` | transactional outbox / idempotency (shared schema) | – |

### 3.2 Endpoints

| Method & path | Auth | Response / rules |
|---|---|---|
| `POST /api/auth/register` | public | 201 `AuthResponseDto`. `tenantMode: CREATE` creates the tenant and makes the caller ADMIN (409 if the slug exists); `JOIN` needs the join code (404 unknown tenant, 403 wrong code; 429 after `LOGIN_MAX_ATTEMPTS` invalid codes per client address + tenant within `LOGIN_WINDOW_SECONDS`). 409 for a duplicate e-mail |
| `POST /api/auth/login` | public | 200 `AuthResponseDto`; 401 for bad credentials (constant time); 429 after `LOGIN_MAX_ATTEMPTS` (10) attempts per client address + tenant + e-mail within `LOGIN_WINDOW_SECONDS` (300); the slot is taken before the password check (parallel bursts cannot overshoot) and a successful sign-in resets the count. IPv6 addresses count per /64; counters are in memory per instance |
| `POST /api/auth/refresh` | public | 200 with a new token pair. Rotation with reuse detection: a reused token revokes its whole family; a 30 s grace covers parallel tabs, but only while the successor token is still live |
| `POST /api/auth/logout` | public | 204; revokes the token family |
| `GET /api/users/me`, `PATCH /api/users/me` | bearer | profile; PATCH `displayName` / `timezone` → `UserProfileUpdated` |
| `GET /api/users?q=` | bearer | members of the caller's tenant (`id`, `displayName`, `role`, `createdAt`); `q` matches display names only |
| `GET /api/tenants/current` | bearer | `TenantDto` (the join code only for admins) |
| `GET /api/tenants/lookup/:slug` | public | `{ slug, name }` for onboarding |
| `GET /.well-known/jwks.json` | public | public signing keys (no `/api` prefix; fetched by every service and the web BFF) |
| `GET /internal/tenants/:t/users/:u` | internal token | user profile |
| `POST /internal/tenants/:t/users/lookup` | internal token | `{ ids }` → `{ id, displayName, timezone }[]` (challenge-service: invitee names when sending invites; feeds and participants use denormalised names) |

Events (outbox): `UserRegistered`, `UserProfileUpdated`.
Access token: RS256 with a `kid` header; claims `sub`, `tid`, `tslug`, `role`, `name`, `email`, `tz`; issuer
`habitloop-user-service`, audience `habitloop`; lifetime `ACCESS_TOKEN_TTL_SECONDS` (900). Refresh token: opaque
`rt.<tenantId>.<random>`, stored as a SHA-256 hash, lifetime `REFRESH_TOKEN_TTL_SECONDS` (604800).

## 4. Activity Service (`services/activity-service`, port 3002)

Owns habits (activities), their schedule rules and the occurrence log (DONE / MISSED).

### 4.1 Tables (`activity_db`, all tenant tables with RLS)

```sql
activities (
  id uuid PK, tenant_id uuid, user_id uuid,
  name varchar(80), description varchar(500) NULL,
  category activity_category DEFAULT 'OTHER',
  schedule jsonb,                     -- ActivitySchedule (normalized)
  target_value numeric(12,2) NULL, target_unit varchar(20) NULL,
  status activity_status DEFAULT 'ACTIVE',
  challenge_id uuid NULL, color varchar(9) NULL,
  created_at, updated_at, completed_at NULL)
  INDEX (tenant_id, user_id, status)
  UNIQUE (tenant_id, user_id, challenge_id) WHERE challenge_id IS NOT NULL AND status <> 'ARCHIVED'

activity_logs (
  id uuid PK, tenant_id, user_id, activity_id FK -> activities ON DELETE CASCADE,
  status log_status, occurred_at timestamptz, local_date date,
  value numeric(12,2) NULL, unit varchar(20) NULL, note varchar(280) NULL,
  source log_source DEFAULT 'MANUAL', source_event_id varchar(120) NULL,
  created_at, updated_at)
  UNIQUE (activity_id, local_date)                       -- one outcome per scheduled day
  UNIQUE (tenant_id, source_event_id) WHERE source_event_id IS NOT NULL
  INDEX (tenant_id, user_id, occurred_at DESC)
```

### 4.2 Endpoints (all: bearer token, caller must own the activity)

| Method & path | Body / query | Response | Events |
|---|---|---|---|
| `POST /api/activities` | `{ name, description?, category?, schedule: ScheduleDto, targetValue?, targetUnit?, color?, challengeId? }` (schedule.timezone defaults to the user's `tz` claim) | 201 `ActivityDto` | `ActivityCreated` |
| `GET /api/activities` | `?status=ACTIVE\|PAUSED\|COMPLETED\|ARCHIVED\|all` (default = everything except ARCHIVED) | `ActivityDto[]` incl. `today` | – |
| `GET /api/activities/today` | – | ACTIVE activities scheduled today (in each activity's time zone), sorted by `preferredTime`, with `today` status | – |
| `GET /api/activities/logs/recent` | `?limit=20` (≤100) | `ActivityLogDto[]` incl. `activityName` | – |
| `GET /api/activities/:id` | – | `ActivityDto` | – |
| `PATCH /api/activities/:id` | `{ name?, description?, category?, targetValue?, targetUnit?, color?, status?: ACTIVE\|PAUSED, schedule? }` | `ActivityDto` | `ActivityUpdated` (+ `ActivityScheduleChanged` reason USER when the schedule changed) |
| `PUT /api/activities/:id/schedule` | partial `{ frequency?, daysOfWeek?, preferredTime?, timezone?, durationMinutes?, reason?: USER\|RECOMMENDATION, recommendationId? }` merged into the current schedule | `ActivityDto` | `ActivityScheduleChanged` |
| `POST /api/activities/:id/complete` | – | `ActivityDto` (status COMPLETED) | `ActivityCompleted` |
| `DELETE /api/activities/:id` | – | 204 (status ARCHIVED) | `ActivityArchived` |
| `POST /api/activities/:id/logs` | `{ status: DONE\|MISSED, occurredAt?, localDate?, time?, value?, note? }` | 201 `ActivityLogDto` | `ActivityLogged` |
| `POST /api/activities/:id/logs/batch` | `{ logs: LogActivityDto[] }` (≤100, used for history import / demo backfill) | `{ imported, logs }` | `ActivityLogged` × n |
| `GET /api/activities/:id/logs` | `?from&to&limit` | `ActivityLogDto[]` newest first | – |
| `GET /internal/tenants/:tid/activities/:id` | internal token | `ActivityDto` | – |
| `GET /internal/tenants/:tid/users/:uid/activities` | `?status=ACTIVE` | `ActivityDto[]` | – |

**Log rules.** Occurrences are upserted on `(activity_id, local_date)`; overwriting reports `previousStatus`.
- `localDate` given → `occurredAt = zonedTimeToUtc(localDate, time ?? preferredTime, tz)`.
- `occurredAt` given → `localDate = localParts(occurredAt, tz).date`.
- neither → DONE: now; MISSED: today at `preferredTime`.
- Future dates → 400; older than 365 days → 400; COMPLETED/ARCHIVED activities → 409.

**Consumer (`activity-service-queue`).** `PartnerEventNormalized`: for every metric with `activityId` and
`meetsTarget === true`, upsert a DONE log with `source = INTEGRATION`,
`source_event_id = <rawEventId>:<metric>`, `value/unit` from the metric (device evidence overwrites a
manual MISSED for that day). Skip silently when the activity is missing, belongs to another user, or is
not ACTIVE. Idempotent via `processed_events` and the unique `source_event_id`.

## 5. Challenge Service (`services/challenge-service`, port 3003)

Communities, invites and participation. Joining creates the participant's own activity in the Activity
Service from the challenge's activity template (synchronous call forwarding the user's JWT, with a
compensating archive call if the local transaction fails).

### 5.1 Tables (`challenge_db`, RLS)

```sql
challenges (id, tenant_id, owner_id, owner_name, title varchar(100), description varchar(1000) NULL,
            visibility challenge_visibility, category varchar(20), start_date date, end_date date,
            goal_count int, activity_template jsonb, cover_color varchar(9) NULL, created_at, updated_at)
challenge_participants (challenge_id FK, tenant_id, user_id, display_name, activity_id uuid,
            status participant_status, joined_at, left_at NULL, PRIMARY KEY (challenge_id, user_id))
challenge_invites (id, tenant_id, challenge_id FK, inviter_id, inviter_name, invitee_id, invitee_name,
            status invite_status, message varchar(280) NULL, created_at, responded_at NULL)
            UNIQUE (challenge_id, invitee_id) WHERE status = 'PENDING'
feed_items (id, tenant_id, challenge_id FK, user_id, display_name, type feed_item_type,
            message varchar(280), created_at)  INDEX (tenant_id, created_at DESC)
```

Visibility: a challenge is visible to a user when it is PUBLIC, or the user is the owner, an active participant,
or has a PENDING invite. Status is derived from dates (UTC): UPCOMING / ACTIVE / ENDED.

### 5.2 Endpoints

| Method & path | Body / query | Response | Events |
|---|---|---|---|
| `POST /api/challenges` | `{ title, description?, visibility, startDate, endDate, goalCount, activityTemplate: { name, category, frequency, daysOfWeek?, preferredTime, targetValue?, targetUnit? }, coverColor?, autoJoin? = true }` | 201 `ChallengeDetailDto` | `ChallengeCreated` (+ join events) |
| `GET /api/challenges` | `?scope=all\|discover\|joined\|invited` | `ChallengeDto[]` | – |
| `GET /api/challenges/feed` | `?limit=30` | `FeedItemDto[]` (challenges visible to me) | – |
| `GET /api/challenges/invites` | `?status=PENDING` | `ChallengeInviteDto[]` (I am invitee) | – |
| `POST /api/challenges/invites/:inviteId/accept` | – | `ChallengeDetailDto` | `ChallengeInviteResponded`, `ChallengeJoined` |
| `POST /api/challenges/invites/:inviteId/decline` | – | `ChallengeInviteDto` | `ChallengeInviteResponded` |
| `GET /api/challenges/:id` | – | `ChallengeDetailDto` | – |
| `GET /api/challenges/:id/feed` | `?limit=30` | `FeedItemDto[]` | – |
| `POST /api/challenges/:id/join` | – | `ChallengeDetailDto` (PUBLIC, or PRIVATE with a pending invite which is auto-accepted; 409 if joined/ended) | `ChallengeJoined` |
| `POST /api/challenges/:id/leave` | – | 204 (participant LEFT, its activity archived) | `ChallengeLeft` |
| `POST /api/challenges/:id/invites` | `{ inviteeIds: uuid[1..20], message? }` (owner or active participant; names resolved via user-service internal lookup) | `ChallengeInviteDto[]` | `ChallengeInviteSent` × n |

**Consumer (`challenge-service-queue`).** `ActivityLogged` with `challengeId` and status DONE → feed item
`CHECKED_IN` ("Mei checked in: 10K Steps"), but only for a first DONE (not a re-save of an already DONE day) from an
ACTIVE participant on the activity created when they joined (`challenge_participants.activity_id`); other logs are acknowledged
and ignored (WARN `challenge.checkin_ignored` when the activity differs). `UserProfileUpdated` → refresh `display_name` of that
user's participant rows. Idempotent via `processed_events`.

## 6. Integration Service (`services/integration-service`, port 3004)

Partner/wearable connections and webhook ingestion (end-to-end flow step 3).

### 6.1 Tables (`integration_db`)

```sql
integration_connections (id, tenant_id, user_id, provider varchar(30), status connection_status,
            external_account_id varchar(80), webhook_secret_enc text, mappings jsonb, timezone varchar(64),
            last_event_at NULL, event_count int DEFAULT 0, created_at, updated_at, disconnected_at NULL)
            UNIQUE (tenant_id, user_id, provider) WHERE status = 'CONNECTED'           -- RLS
webhook_routes (connection_id uuid PK, tenant_id uuid, provider varchar(30))         -- NOT RLS: resolves the tenant of an unauthenticated webhook call
partner_events (id, tenant_id, user_id, connection_id, provider, external_event_id varchar(120),
            payload jsonb, status partner_event_status, reasons jsonb NULL, summary varchar(280) NULL,
            received_at, processed_at NULL)
            UNIQUE (connection_id, external_event_id)                                   -- RLS
```

Webhook secrets are encrypted at rest with AES-256-GCM (`INTEGRATION_ENCRYPTION_KEY`, Secrets Manager).

### 6.2 Endpoints

| Method & path | Body / query | Response | Events |
|---|---|---|---|
| `GET /api/integrations/providers` | – | `PartnerProvider[]` | – |
| `GET /api/integrations/connections` | – | `ConnectionDto[]` (CONNECTED) | – |
| `POST /api/integrations/connections` | `{ provider, mappings: [{ metric, activityId, threshold? }] (1..5) }` – activities verified via activity-service with the user's token; simulated OAuth | 201 `ConnectionDto` incl. `webhookSecret` (shown once) | `IntegrationConnected` |
| `PATCH /api/integrations/connections/:id` | `{ mappings }` | `ConnectionDto` | – |
| `DELETE /api/integrations/connections/:id` | – | 204 | `IntegrationDisconnected` |
| `POST /api/integrations/connections/:id/simulate` | `{ metric, value, occurredAt? }` – builds the provider-native payload, signs it and calls the public webhook over HTTP (full verification path) | `{ ack: WebhookAckDto, payload }` | (via webhook) |
| `POST /api/integrations/webhooks/:provider/:connectionId` | **public**, raw JSON body, headers `x-habitloop-timestamp` (unix s, ±300 s) and `x-habitloop-signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<rawBody>")>` | 202 `WebhookAckDto` (200 + `duplicate: true` for replays) | `PartnerEventReceived` |
| `GET /api/integrations/events` | `?limit=20&connectionId=` | `PartnerEventDto[]` | – |

External event id per provider: fitpulse `id`, stridesync `eventId`, zenmind `uuid`, aquatrack `event_id`
(fallback: SHA-256 of the raw body). Webhook errors: 401 bad/missing signature or stale timestamp
(`integration.webhook_signature_invalid`), 404 unknown connection/provider mismatch, 409 disconnected,
413 body > 64 KB.

**Consumer (`integration-service-queue`).** `PartnerEventNormalized` → status NORMALIZED + summary
(e.g. `steps 10432 ≥ 8000 ✓ (mapped)` / `steps 5000 < 8000` / `steps 10432 (not mapped)`),
`PartnerEventRejected` → status REJECTED + reasons.

## 7. partner-event-processor Lambda (`lambdas/partner-event-processor`)

Triggered by EventBridge for `PartnerEventReceived` (end-to-end flow step 4). Pure, deterministic
function + a small publishing shell.

1. **Validate** the envelope and provider payload. Rules per provider:
   - fitpulse: `id` string, `kind = "activity.summary"`, `metric ∈ {steps, active_minutes, sleep_hours}`, numeric `value` (steps ≤ 100 000, minutes ≤ 1 440, hours ≤ 24), `unit` matches (`count`, `min`/`minutes`, `h`/`hours`), ISO `recorded_at`.
   - stridesync: `eventId`, `type = "run.completed"`, `distanceMeters` 0–300 000, `durationSeconds` 0–86 400, ISO `endedAt` (fallback `startedAt + duration`).
   - zenmind: `uuid`, `event = "session_finished"`, `minutes` 0–600, `finished_at` epoch seconds.
   - aquatrack: `event_id`, `kind = "daily_total"`, `daily_total_ml` 0–20 000, ISO `ts`.
   - Common: timestamp not more than 10 min in the future, not older than 30 days.
2. **Normalize** to canonical metrics `{ metric, value, unit, occurredAt }` (stridesync yields `run_distance_km` (2 dp) and `run_duration_min` (1 dp); zenmind epoch → ISO; unit aliases resolved).
3. **Enrich** each metric with local date/minute/day-of-week in the user's time zone, the mapped `activityId`, the threshold (mapping threshold or provider default) and `meetsTarget`.
4. **Emit** `PartnerEventNormalized` or `PartnerEventRejected` (`source = habitloop.integration.processor`) with a **deterministic eventId** derived from `rawEventId`, so retries are deduplicated downstream.
5. Publishing errors throw → Lambda async retries (2) → on-failure destination `partner-event-processor-dlq`.

Packaging: esbuild bundle (`dist/handler.mjs`), container image `public.ecr.aws/lambda/nodejs:24` (pushed to ECR).

## 8. Analytics Service (`services/analytics-service`, port 3005)

Aggregates consistency, trends, streaks, cohorts and challenge progress into DynamoDB (flow step 6).

### 8.1 DynamoDB single-table design – `habitloop-analytics` (PK, SK strings; TTL attribute `ttl`)

| Item | PK | SK | Attributes |
|---|---|---|---|
| Activity stats | `T#<t>#U#<u>` | `A#<activityId>` | name, category, status, schedule, challengeId, doneCount, missedCount, currentStreak, longestStreak, lastDoneDate, hourDone[24], hourMissed[24], dowDone[7], dowMissed[7], recentDoneMinutes[≤60], recentDays[≤30], last14Done, last14Missed, updatedAt |
| Activity day | `T#<t>#U#<u>#A#<a>` | `D#<yyyy-mm-dd>` | status, minute, dow, source, value, logId, updatedAt |
| User day | `T#<t>#U#<u>` | `DAY#<yyyy-mm-dd>` | one attribute `A_<activityId>` = DONE/MISSED per activity (idempotent overwrite) |
| User summary | `T#<t>#U#<u>` | `SUMMARY` | displayName, timezone, registeredAt, cohort, totalDone, totalMissed, activeActivities, currentStreak, bestStreak, doneToday, missedToday, version (atomic counter), lastEvent, updatedAt |
| Cohort member | `T#<t>#COHORTS` | `W#<isoWeek>#U#<u>` | userId, registeredAt |
| Challenge meta | `T#<t>#C#<c>` | `META` | title, goalCount, startDate, endDate, visibility, ownerId |
| Challenge participant | `T#<t>#C#<c>` | `P#<u>` | displayName, activityId, status, joinedAt, doneCount, missedCount, currentStreak, lastCheckIn |
| Processed event | `EVT#<consumer>#<eventId>` | `EVT` | ttl (30 days) |

All aggregates are **recomputed from the day items** (not incremented), so re-processing a duplicate or
out-of-order event is harmless (idempotent by construction). Only `SUMMARY.version` is incremented;
it drives live dashboard updates.

**Streaks.** Per activity: walk scheduled days backwards from today (activity tz); today without a log
does not break the streak; a scheduled day without DONE ends it; non-scheduled days are skipped.
Overall: consecutive local days (up to today, or yesterday if nothing is logged today) with ≥ 1 DONE.

### 8.2 Event handling

| Event | Effect |
|---|---|
| `ActivityLogged` | put day item → recompute activity stats → set user-day attribute → recompute summary (+version) → recompute challenge participant (if challengeId) → publish `AnalyticsUpdated` (reason ACTIVITY_LOGGED, source) |
| `ActivityCreated/Updated/ScheduleChanged/Completed/Archived` | upsert activity meta → recompute summary → publish `AnalyticsUpdated` (ACTIVITY_CHANGED) |
| `ChallengeCreated` | challenge META |
| `ChallengeJoined/Left` | participant item status (stats seeded from activity stats) → `AnalyticsUpdated` (CHALLENGE_CHANGED) |
| `UserRegistered` | summary profile fields + cohort membership |
| `UserProfileUpdated` | summary displayName / timezone |

### 8.3 Endpoints

| Method & path | Response |
|---|---|
| `GET /api/analytics/me/summary` | `AnalyticsSummaryDto` (non-archived activity stats included) |
| `GET /api/analytics/me/trends?days=30` (7–180) | `TrendPointDto[]` (missing days filled with zeros) |
| `GET /api/analytics/activities/:activityId` | `ActivityStatsDto` |
| `GET /api/analytics/challenges/:challengeId/leaderboard` | `LeaderboardEntryDto[]` (doneCount desc, streak desc). PRIVATE challenges: owner and ACTIVE participants only (404 otherwise) |
| `GET /api/analytics/cohorts?weeks=8` | `CohortRowDto[]` – retention by signup week |
| `GET /api/analytics/stream` | **SSE**: `connected`, then `analytics.updated` (`AnalyticsStreamEventDto`) whenever the user's summary version changes (2 s poll per connection, 15 s heartbeat; works across many ECS tasks; at most `STREAM_MAX_PER_USER` = 5 open streams per user and service instance, 429 beyond - the counter is in memory, so the fleet-wide limit is that value times the number of tasks) |
| `GET /internal/tenants/:t/users/:u/activities/:a/stats` | `ActivityStatsDto` (recommendation-service) |
| `GET /internal/tenants/:t/users/:u/activities` | `ActivityStatsDto[]` |

## 9. Recommendation Service (`services/recommendation-service`, port 3006)

Suggests better timing and frequency (flow step 7) and applies accepted suggestions.

### 9.1 Storage – `habitloop-recommendations`

PK `T#<t>#U#<u>`, SK `R#<recommendationId>`; attributes = `RecommendationDto` + `tenantId`, `userId`,
`fingerprint` (`activityId:type:suggested`). Processed events: PK `EVT#…`.

### 9.2 Engine (pure function `recommend(stats, activity) -> Candidate[]`)

*Inputs:* `ActivityStatsDto` from analytics (histograms, recent completion minutes, last-14-day counts)
and the current `ActivityDto` (schedule) from activity-service.

**TIMING** – "do it when you actually do it"
1. Needs ≥ 4 logs and ≥ 3 DONE.
2. Find the densest 90-minute window over the recent DONE minutes; `windowShare = inWindow / done`. Needs ≥ 0.6.
3. `suggested = round15(median(minutes in window))`; `current = preferredTime`. Needs a shift ≥ 45 min, and ≤ 40 % of completions within ±45 min of the current time.
4. `confidence = clamp(0.35 + 0.4·windowShare + 0.25·min(1, n/14), 0, 0.95)`;
   `expected = min(0.95, (done + missed·windowShare·0.5) / n)`.

**FREQUENCY**
- DAILY with ≥ 7 logs in the last 14 days and a 14-day rate < 50 % → WEEKLY on the K strongest weekdays,
  `K = clamp(round(7·rate14) + 1, 3, 5)`, ranked by Laplace-smoothed weekday success `(done+1)/(done+missed+2)`.
- WEEKLY with ≥ 8 logs, rate ≥ 85 % and < 7 days → add the strongest unscheduled weekday ("level up").

**DAYS** (WEEKLY) – a scheduled weekday with ≥ 3 samples and ≥ 70 % misses is swapped for the best
unscheduled weekday (or dropped when there is no better day).

At most one candidate per type per activity.

### 9.3 Lifecycle

- `generateFor(tenant, user, activityId)`: non-ACTIVE activity → expire its PENDING recs. Otherwise run the
  engine; PENDING recs whose fingerprint disappeared → EXPIRED; same fingerprint PENDING → refreshed;
  DISMISSED within 7 days → suppressed; new → PENDING + `RecommendationGenerated`.
- Triggers: `AnalyticsUpdated` (with activityId), `ActivityScheduleChanged/Completed/Archived` (expire
  stale PENDING), `POST /refresh` (all ACTIVE activities).

### 9.4 Endpoints

| Method & path | Response | Notes |
|---|---|---|
| `GET /api/recommendations?status=PENDING` | `RecommendationDto[]` | `status=all` for history |
| `GET /api/recommendations/:id` | `RecommendationDto` | |
| `POST /api/recommendations/refresh` | `RecommendationDto[]` | regenerate for all ACTIVE activities |
| `POST /api/recommendations/:id/accept` | `{ recommendation, activity }` | calls `PUT /api/activities/:id/schedule` with the user's JWT (`reason: RECOMMENDATION`), then ACCEPTED + `RecommendationAccepted`; 409 if not PENDING |
| `POST /api/recommendations/:id/dismiss` | `RecommendationDto` | `{ reason? }`, `RecommendationDismissed` |

## 10. Local EventBridge emulator (`tools/eventbridge-local`, port 4010)

Speaks the AWS JSON 1.1 `AWSEvents.PutEvents` protocol so services use the real
`@aws-sdk/client-eventbridge` locally. Loads `infra/events/rules.json`, matches each event (subset of
EventBridge pattern syntax: exact values, `prefix`, `suffix`, `anything-but`, `exists`, `numeric`,
`equals-ignore-case`, nested objects, array values) and delivers asynchronously:
- `sqs` targets → ElasticMQ `SendMessage` (body = full EventBridge envelope), 3 attempts;
- `lambda` targets → Lambda Runtime Interface Emulator `POST /2015-03-31/functions/function/invocations`,
  3 attempts (like async invocation), then the on-failure DLQ queue. Invocations of one function are queued
  (the RIE serves one request at a time; overlapping requests would crash it).
`GET /health`, `GET /events` (last 200 events with matched rules and delivery results – a tiny event explorer).

## 11. Web (SvelteKit BFF, `frontend/web`, port 3000)

SvelteKit 3 (Svelte 5 runes) with adapter-node. The browser only talks to SvelteKit; SvelteKit's server
(load functions, **form actions**, `/stream` SSE proxy) calls the microservices with the access token
from an httpOnly cookie (transparent refresh with the refresh-token cookie). Reusable **Lit** web
components live in `packages/ui`.

| Route | Purpose | Form actions |
|---|---|---|
| `/onboarding` | sign in / register (create or join a tenant) | `login`, `register` |
| `/onboarding/first-habit` | guided first activity | `create` |
| `/dashboard` | today's agenda, KPIs, streaks, trend chart, live feed (SSE) | `log` |
| `/activities` | list + create | `create`, `log` |
| `/activities/[id]` | details, history heatmap, schedule edit, backfill, complete/archive | `log`, `updateSchedule`, `setStatus` (pause / resume), `complete`, `archive`, `backfill` |
| `/analytics` | trends, per-activity completion/time-of-day charts, cohorts | – |
| `/challenges` | challenge feed: discover / joined / invites / community feed, create | `create`, `join`, `acceptInvite`, `declineInvite` |
| `/challenges/[id]` | details, leaderboard, participants, invite members | `join`, `leave`, `invite` |
| `/integrations` | partner tiles, connect with metric→activity mapping, simulate device event, event log | `connect`, `disconnect`, `simulate` |
| `/recommendations` | actionable timing/frequency suggestions with evidence charts, history | `accept`, `dismiss`, `refresh` |
| `/settings` | profile (name, time zone) | `update` |

Lit components (`hl-` prefix): `hl-activity-summary`, `hl-challenge-card`, `hl-partner-tile`,
`hl-bar-chart`, `hl-trend-chart`, `hl-heatmap`, `hl-progress-ring`, `hl-stat-tile`.
Rune state: `AppState` (toasts, live-connection status, last update) created per browser tab in the root layout
and shared through context (never a module singleton). Every `analytics.updated` SSE event - fired after every
manual log **and** after every processed device event - triggers `invalidate('app:live')`, which reloads the
load functions that declare `depends('app:live')`.

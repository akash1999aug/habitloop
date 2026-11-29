# HabitLoop

**A multi-tenant activity platform with community challenges, wearable/partner integrations and personalised schedule recommendations.**

Users track habits, join public or private challenges, connect wearables or partner apps, and get timing and
frequency recommendations based on when they actually follow through. HabitLoop is built as six NestJS
microservices, an event-driven integration pipeline (EventBridge, Lambda and SQS) and a SvelteKit front end
that uses reusable Lit components. It runs fully locally with Docker Compose, and its Terraform stack (validated offline, not yet applied to an AWS
account) deploys it to AWS.

![HabitLoop dashboard](docs/screenshots/walkthrough/16-dashboard-device-sync.png)

## Deliverables

| # | Deliverable | Where |
|---|---|---|
| 1 | Source code with commit history | this repository (conventional commits, one per component) |
| 2 | Architecture overview: system design and microservice interactions, including the Recommendation Service | [Architecture](#2-architecture-overview) below · details in [docs/design/service-specifications.md](docs/design/service-specifications.md) |
| 3 | Setup guide: run the app locally with Docker Compose | [Setup guide](#3-setup-guide-docker-compose) |
| 4 | API documentation: OpenAPI/Swagger specs and a Postman collection, including the Recommendation Service | [docs/api](docs/api/README.md): 6 OpenAPI specs, a Postman collection and environments |
| 5 | User walkthrough: the end-to-end scenario | [docs/walkthrough.md](docs/walkthrough.md) (17 screenshots) |
| 6 | Network architecture diagram | [docs/diagrams/network-architecture.drawio](docs/diagrams/network-architecture.drawio) (draw.io) · [PNG](docs/diagrams/network-architecture.png) |
| 7 | Cloud deployment documentation | [docs/cloud-deployment.md](docs/cloud-deployment.md) (14 evidence screenshots of the verified local stack and Terraform) · [infra/terraform](infra/terraform/README.md) |

## Contents

1. [Overview](#1-overview)
2. [Architecture overview](#2-architecture-overview)
3. [Setup guide (Docker Compose)](#3-setup-guide-docker-compose)
4. [Developer guide](#4-developer-guide)
5. [Testing and verification](#5-testing-and-verification)
6. [Limitations and next steps](#6-limitations-and-next-steps)

---

## 1. Overview

| Capability | How HabitLoop delivers it |
|---|---|
| Multi-tenant communities | Users register into a **tenant** (create one, or join with a join code). Each tenant's data is isolated by Postgres Row-Level Security and tenant-prefixed DynamoDB keys. |
| Habits and schedules | Activities have DAILY or WEEKLY rules with a preferred time in the user's IANA time zone. Each scheduled day gets one outcome, DONE or MISSED, and the whole activity can be marked COMPLETED. |
| Community challenges | Challenges can be public or private (invite only). Joining creates the challenge's activity for you. The leaderboard and feed update from check-in events. |
| Wearable / partner integrations | Four mock providers (FitPulse, StrideSync, ZenMind, AquaTrack) send HMAC-signed webhooks. A Lambda validates, normalises and enriches them, and metrics that meet a target mark your activity done automatically. |
| Analytics | Completion trends, per-activity and overall streaks, time-of-day and weekday patterns, cohort retention and challenge leaderboards, stored in DynamoDB. |
| Recommendations | TIMING ("move it to 07:15"), FREQUENCY ("make it 3 days a week") and DAYS ("swap Friday for Thursday") suggestions with evidence. Accepting one updates the schedule. |
| Live dashboard | After every manual log or device event, analytics bumps a version and Server-Sent Events push an update. The SvelteKit app then refreshes the page data. |

---

## 2. Architecture overview

### 2.1 System context

```mermaid
flowchart LR
    U[Users<br/>browser] -->|HTTPS| EDGE[CloudFront<br/><i>local: nginx gateway</i>]
    P[Wearables &<br/>partner apps] -->|signed webhooks| EDGE
    EDGE -->|/_app/immutable/*| S3[(S3<br/>static assets)]
    EDGE -->|pages, form actions, /stream| WEB[web<br/>SvelteKit BFF]
    EDGE -->|/api/*| ALB{{ALB path routing}}
    WEB --> ALB
    subgraph Microservices[ECS Fargate · Service Connect]
      US[user-service]
      AS[activity-service]
      CS[challenge-service]
      IS[integration-service]
      AN[analytics-service]
      RS[recommendation-service]
    end
    ALB --> US & AS & CS & IS & AN & RS
    US & AS & CS & IS --> PG[(RDS PostgreSQL<br/>database per service)]
    AN & RS --> DDB[(DynamoDB)]
    AS & CS & IS & US -->|outbox → PutEvents| EB[[EventBridge bus]]
    AN & RS -->|PutEvents| EB
    EB -->|PartnerEventReceived| L[λ partner-event-processor]
    L -->|PartnerEventNormalized / Rejected| EB
    EB -->|rules| Q[[SQS queue + DLQ<br/>per consumer]]
    Q --> AS & CS & IS & AN & RS
```

The browser only talks to the **SvelteKit BFF** (pages, form actions, the `/stream` SSE endpoint). The BFF calls
the services with the user's access token from an httpOnly cookie. `/api/*` is also exposed through the same
edge, so Postman, Swagger and partner webhooks can reach the services directly.

### 2.2 Microservices

| Service | Responsibility | Data store | Publishes | Consumes (SQS) |
|---|---|---|---|---|
| **user-service** `:3001` | Authentication with RS256 JWT and JWKS, rotating refresh tokens, tenants, tenant-aware profiles | Postgres `user_db` | `UserRegistered`, `UserProfileUpdated` | – |
| **activity-service** `:3002` | Habits, schedule rules, DONE/MISSED occurrence log, completion; turns device evidence into logs | Postgres `activity_db` | `ActivityCreated/Updated/ScheduleChanged/Completed/Archived/Logged` | `PartnerEventNormalized` |
| **challenge-service** `:3003` | Public/private challenges, invites, participation, community feed | Postgres `challenge_db` | `ChallengeCreated/Joined/Left`, `ChallengeInviteSent/Responded` | `ActivityLogged` (check-ins), `UserProfileUpdated` |
| **integration-service** `:3004` | Partner connections (simulated OAuth), metric→activity mapping, signed webhook ingestion (raw events in RDS) | Postgres `integration_db` | `IntegrationConnected/Disconnected`, `PartnerEventReceived` | `PartnerEventNormalized/Rejected` |
| **analytics-service** `:3005` | Completion trends, streaks, histograms, cohorts, leaderboards; SSE live updates | DynamoDB `habitloop-analytics` | `AnalyticsUpdated` | activity, challenge and user events |
| **recommendation-service** `:3006` | Timing and frequency optimisation; accepting a suggestion applies the schedule | DynamoDB `habitloop-recommendations` | `RecommendationGenerated/Accepted/Dismissed` | `AnalyticsUpdated`, activity lifecycle events |
| **partner-event-processor** (Lambda) | Validates, normalises and enriches partner payloads (four provider formats) | – | `PartnerEventNormalized/Rejected` | `PartnerEventReceived` (EventBridge target) |
| **web** `:3000` | SvelteKit BFF: SSR pages, form actions, SSE proxy, Lit components | – | – | – |

All services share `packages/common`, which provides:
- configuration and JSON logging
- a global auth guard
- the EventBridge publisher and SQS consumer
- the transactional outbox and tenant-scoped database access
- the health check, Swagger setup and service client

`packages/contracts` holds the framework-free event and API types shared with the Lambda and the web app.

### 2.3 Microservice interactions

**Synchronous (REST over HTTP).** In AWS these calls go through ECS Service Connect DNS names such as
`http://activity-service:3002`, the same names Docker Compose uses.

| Caller → callee | Why | Auth |
|---|---|---|
| web → all services | page data and form actions | user's access token (from the httpOnly cookie) |
| every service → user-service `/.well-known/jwks.json` | verify RS256 tokens (keys cached; only user-service holds the private key) | public |
| challenge → activity `POST /api/activities` | joining creates the participant's own activity (archived again if the local transaction fails) | user's JWT forwarded |
| challenge → user `POST /internal/.../users/lookup` | resolve invitee names | `x-internal-token` |
| integration → activity `GET /api/activities/:id` | verify mapped activities belong to the user | user's JWT forwarded |
| recommendation → analytics `/internal/.../stats`, activity `/internal/.../activities` | inputs for the engine | `x-internal-token` |
| recommendation → activity `PUT /api/activities/:id/schedule` | apply an accepted suggestion (`reason: RECOMMENDATION`) | user's JWT forwarded |

**Asynchronous (events).** Producers stage events in a transactional outbox inside the same database
transaction as the state change, and a relay publishes them to the EventBridge bus `habitloop-events`. Rules
route each event to the consuming service's SQS queue, which has a DLQ, or to the Lambda. The routing lives in
one file, [`infra/events/rules.json`](infra/events/rules.json), read by both the local EventBridge emulator and
Terraform, so local and cloud routing cannot drift.

| Event | Producer | Routed to |
|---|---|---|
| `PartnerEventReceived` | integration | **Lambda** partner-event-processor |
| `PartnerEventNormalized` | Lambda | activity (creates DONE logs), integration (status) |
| `PartnerEventRejected` | Lambda | integration (status + reasons) |
| `Activity*` (incl. `ActivityLogged`) | activity | analytics; `ActivityLogged` with a `challengeId` also goes to challenge |
| `ActivityScheduleChanged/Completed/Archived` | activity | recommendation (expire stale suggestions) |
| `ChallengeCreated/Joined/Left` | challenge | analytics (leaderboards) |
| `UserRegistered`, `UserProfileUpdated` | user | analytics (cohorts); profile updates also go to challenge |
| `AnalyticsUpdated` | analytics | recommendation (regenerate) |
| all `habitloop.*` | – | CloudWatch Logs audit log group (AWS only) |

**End-to-end flow** (numbered as in the case study):

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Web as web (BFF)
    participant Int as integration-service
    participant EB as EventBridge
    participant L as λ partner-event-processor
    participant Act as activity-service
    participant An as analytics-service
    participant Rec as recommendation-service
    User->>Web: sign up, create habit, join challenge, connect wearable (1)(2)
    Note over Int: wearable POSTs a signed webhook
    Int->>Int: verify HMAC + replay window, store raw event in RDS (3)
    Int->>EB: PartnerEventReceived (outbox)
    EB->>L: rule → invoke (4)
    L->>L: validate · normalise units/timestamps · enrich (local day, mapped activity, target)
    L->>EB: PartnerEventNormalized (deterministic event id)
    EB->>Act: SQS → DONE occurrence stored as an activity log (5)
    Act->>EB: ActivityLogged (outbox)
    EB->>An: SQS → recompute streaks, trends, leaderboard → DynamoDB (6)
    An-->>Web: SSE analytics.updated → dashboard refreshes live
    An->>EB: AnalyticsUpdated
    EB->>Rec: SQS → generate timing/frequency suggestion → DynamoDB (7)
    User->>Web: Recommendations page → Accept
    Web->>Rec: POST /recommendations/:id/accept
    Rec->>Act: PUT /activities/:id/schedule (reason RECOMMENDATION)
    Note over Act,Rec: every component writes JSON logs and metrics to CloudWatch (8)
```

### 2.4 The Recommendation Service

The engine is a pure, unit-tested function (`recommend(stats, activity)`). Its inputs are the activity's
analytics: hour and weekday histograms of DONE and MISSED, the times of recent completions, and 14-day counts.

| Type | Detects | Suggests |
|---|---|---|
| **TIMING** | At least 60% of recent completions fall in a dense 90-minute window that sits 45 minutes or more away from the scheduled time, with few completions near the scheduled slot. The window search wraps around midnight. | Move `preferredTime` to the median of that window, rounded to 15 minutes, e.g. *Move "Morning Run" to 07:15* |
| **FREQUENCY** | A daily habit with under 50% adherence over 14 days, or a weekly habit at 85% or more | The K strongest weekdays (Laplace-smoothed), or one extra day ("level up") |
| **DAYS** | One scheduled weekday is missed 70% of the time or more | Swap it for the best unscheduled day, or drop it |

Every suggestion carries a confidence score, the current and expected completion rate, and human-readable
evidence, shown as a chart on the Recommendations page. Suggestions are fingerprinted, so they are refreshed
in place rather than duplicated, and expire when the schedule changes. A dismissed suggestion is suppressed
for 7 days. Accepting one calls the Activity Service with the user's own token.
See [services/recommendation-service/README.md](services/recommendation-service/README.md).

### 2.5 Reliability: idempotency and retries

These address the case study's trade-off that event-driven ingestion "requires idempotency and retry handling":

- **Transactional outbox** in every Postgres service. Events are committed with the state change, then relayed with `FOR UPDATE SKIP LOCKED`, which is safe with many tasks. Delivery is at least once.
- **Idempotent consumers.** Postgres services record `processed_events (eventId, consumer)` in the same transaction. Analytics recomputes aggregates from day items, so a duplicate or out-of-order event is harmless.
- **SQS retry semantics.** A message is deleted only after its handler succeeds. Otherwise it is redelivered, and after 5 attempts it moves to the service's DLQ (alarmed in CloudWatch).
- **Lambda.** Async retries (2) with an on-failure DLQ. Output event ids are derived from the raw event id, so a retry is deduplicated downstream.
- **Webhooks.** HMAC-SHA256 over `timestamp.rawBody` with a ±5-minute replay window. A unique `(connection, externalEventId)` key means a replayed webhook returns `200 duplicate`.
- **Compensation.** If joining a challenge fails after its activity was created, the activity is archived again.
- **Graceful degradation in the BFF.** If one service is down, only its page section is blank. Health endpoints back the Docker, ALB and ECS checks.

### 2.6 Multi-tenancy and security

| Concern | Implementation |
|---|---|
| Tenant isolation | The tenant always comes from the verified JWT (`tid`) or event metadata, never from the request body. Postgres **Row-Level Security** policies use a per-transaction `app.tenant_id`, with `FORCE` so the table owner is filtered too. Tenant-owned DynamoDB keys start with `T#<tenant>` (only the processed-event idempotency markers are keyed `EVT#<consumer>#<eventId>`). |
| Authentication | RS256 access tokens (15 min) signed only by user-service and verified everywhere through JWKS. Opaque rotating refresh tokens (7 days, stored hashed) with reuse detection; logout revokes the whole token family. scrypt password hashing, constant-time login. |
| Abuse protection | Failed sign-ins (per client address + tenant + e-mail) and join-code guesses (per client address + tenant) are throttled: `LOGIN_MAX_ATTEMPTS` per `LOGIN_WINDOW_SECONDS`. An attempt takes its slot before the slow check, so a burst of parallel requests cannot overshoot, and IPv6 clients count per /64. The client address is read from `X-Forwarded-For` across a fixed number of trusted proxies only (`TRUST_PROXY_HOPS` in the services, `XFF_DEPTH` in the web BFF, which forwards the browser's address), so a spoofed header cannot reset the limit. Live-update streams are capped per user and service instance (`STREAM_MAX_PER_USER`). These counters live in memory per task, so with several tasks the effective limits grow with the task count. Swagger UI can be switched off with `SWAGGER_ENABLED=false`. |
| Authorisation | A global guard makes every route need auth unless marked `@Public`. `@Roles` restricts by role, and `/internal/*` routes need a service token and are never routed by the gateway or ALB. |
| Data at rest | RDS and DynamoDB are encrypted. Partner webhook secrets are additionally AES-256-GCM encrypted. |
| Data in transit | HTTPS at CloudFront (TLS 1.2+); `rds.force_ssl`; end-to-end TLS to the ALB with a custom domain. |
| Least privilege | One Postgres role per service (`NOSUPERUSER NOBYPASSRLS`). One IAM task role per service, scoped to its own queue, table and the bus. One execution role per service, scoped to its own secrets. |
| Network | Separate public, application and data subnets with NACLs. The ALB accepts only CloudFront (managed prefix list plus a secret origin header). RDS accepts only the app security group. The data tier has no internet route. |
| Web | Session cookies are httpOnly, SameSite=Lax and Secure in production. SvelteKit CSRF origin checks protect form actions; security headers are set. |
| Secrets and config | Twelve-factor environment variables. Secrets live in AWS Secrets Manager (injected by ECS) and in `.env` locally. |

### 2.7 Frontend design (SvelteKit 3 + Svelte 5 runes + Lit)

- **Routes:** `/onboarding` (sign in, create or join a community), `/onboarding/first-habit`, `/dashboard`, `/activities` and `/activities/[id]`, `/analytics`, `/challenges` (the challenge feed: discover, joined, invites, community feed) and `/challenges/[id]`, `/integrations`, `/recommendations`, `/settings`.
- **Form actions** with `use:enhance` progressive enhancement for:
  - creating activities
  - logging done or missed (optimistic UI), backfilling, rescheduling, completing
  - creating and joining challenges, accepting or declining invites
  - linking or unlinking integrations and sending test device events
  - accepting or dismissing recommendations
- **Reusable Lit components** ([packages/ui](packages/ui/README.md)): `hl-activity-summary`, `hl-challenge-card`, `hl-partner-tile`, and chart widgets `hl-bar-chart`, `hl-trend-chart`, `hl-heatmap`, `hl-progress-ring` and `hl-stat-tile`. They are themed through `--hl-*` CSS custom properties and typed for Svelte.
- **Rune-based state:** an `AppState` class (`$state`/`$derived`) holds toasts, live-connection status and the last update. It is created per browser tab in the root layout and shared through context, never as a module singleton, so SSR cannot leak state between users.
- **Dynamic updates:** one `EventSource('/stream')` per session. Each `analytics.updated` event, after a manual log or a wearable event, triggers `invalidate('app:live')`, and every page whose data can change depends on that key.
- **Hosting:** SSR and form actions need a server, so `web` runs on ECS. The hashed static assets are uploaded to **S3 and served globally by CloudFront**; that is how the case study's S3 requirement fits with SvelteKit form actions.

### 2.8 AWS deployment

![Network architecture](docs/diagrams/network-architecture.png)

| Case study requirement | Implementation (Terraform module) |
|---|---|
| S3 for hosting and global distribution of the frontend | private S3 bucket and CloudFront with OAC (`frontend`) |
| Separate VPC segments for public, app and data | 3-tier VPC across 2 AZs, NACL per tier (`network`) |
| ALB in public subnets → services in private subnets | ALB path rules plus an origin-verify header (`alb`, `ecs-service`) |
| ECS with Auto Scaling | Fargate, Service Connect, CPU/memory and SQS-depth scaling (`ecs-cluster`, `ecs-service`) |
| ECR private registry | 8 repositories with scan on push and immutable tags (`ecr`) |
| RDS for transactional data, DynamoDB for analytics | PostgreSQL 17 database per service; 2 DynamoDB tables (`data`) |
| EventBridge and Lambda | custom bus with rules from `rules.json`, archive, Lambda with DLQ, SQS (`messaging`, `lambda`) |
| Secrets Manager and configuration | per-service secrets and env vars (`secrets`, `services.tf`) |
| Least-privilege IAM | role per task, Lambda and deploy pipeline (`ecs-service`, `lambda`, `iam-github-oidc`) |
| Security groups, NACLs, private subnets, TLS | `security`, `network`, CloudFront and ACM |
| CloudWatch logging, metrics, dashboards, alarms | log groups, metric filters, about 50 alarms → SNS, dashboard (`observability`) |

Step-by-step instructions are in [docs/cloud-deployment.md](docs/cloud-deployment.md).

### 2.9 Trade-offs

| Trade-off | How it is handled |
|---|---|
| Multi-tenant integrations raise data-isolation and event-validation requirements | RLS plus tenant-prefixed keys; signed webhooks; a dedicated Lambda that validates and normalises each provider's format and rejects bad payloads with reasons |
| Event-driven ingestion needs idempotency and retries | outbox, idempotent consumers, SQS DLQs, Lambda retries and DLQ, deterministic event ids (§2.5) |
| Stronger network separation makes debugging harder | structured JSON logs with request ids propagated across services and events; CloudWatch metric filters, alarms and dashboard; EventBridge audit log group and archive; locally an event explorer at `:4010/events` |
| Database per service on one RDS instance | strong ownership boundaries at low cost; can split into separate instances later without code changes |
| BFF on ECS instead of a pure S3 SPA | real form actions and httpOnly sessions; S3 and CloudFront still serve every static asset |
| Synchronous calls in a few places (join → create activity, accept → reschedule) | an immediate, consistent user experience; failures are compensated or surface as a clear 4xx/502 |

### 2.10 Technology stack

NestJS 12 (ESM, Express 5) · TypeScript 6 · TypeORM 1.1 + PostgreSQL 17 · AWS SDK v3 (DynamoDB, SQS, EventBridge)
· jose (JWT/JWKS) · SvelteKit 3 / Svelte 5 / Vite 8 · Lit 3 · Node.js 24 · Docker Compose · Terraform 1.17
(AWS provider 6.74) · GitHub Actions · node:test and Newman for verification.

---

## 3. Setup guide (Docker Compose)

### Prerequisites

- Docker Desktop, or Docker Engine with the Compose v2 plugin. Give Docker about 6 GB of RAM; 13 containers run (plus the one-off `seed`).
- Free host ports: `8080` (app), `5432`, `8000`, `9324`, `4010` (the last four listen on 127.0.0.1 only). Override them in `.env` if needed.
- Optional for development without Docker: Node.js 24+.

### Steps

```bash
# 1. clone
git clone https://github.com/akash1999aug/habitloop.git
cd habitloop

# 2. (optional) override local settings / secrets
cp .env.example .env

# 3. build and start everything (the first build takes a few minutes)
docker compose up -d --build

# 4. wait until all services are healthy
docker compose ps

# 5. load the demo community (5 members, 3 weeks of history, challenges, a wearable)
docker compose --profile seed run --rm seed

# 6. open the app
open http://localhost:8080        # Windows: start http://localhost:8080
```

Then follow the [user walkthrough](docs/walkthrough.md). To register your own user, join the demo community
`habitloop-demo` with join code `DEMO2026`. The seeded accounts sign in with password `HabitLoop!2026`, for
example `priya@habitloop.demo` (admin).

### What is running

| URL | Component |
|---|---|
| http://localhost:8080 | web app (through the nginx gateway, the local stand-in for the ALB) |
| http://localhost:8080/api/users/docs | Swagger UI, User Service (also `/api/activities/docs`, `/api/challenges/docs`, `/api/integrations/docs`, `/api/analytics/docs`, `/api/recommendations/docs`) |
| http://localhost:4010/events | EventBridge emulator: recent events, matched rules and delivery status |
| `localhost:5432` | PostgreSQL 17 (`user_db`, `activity_db`, `challenge_db`, `integration_db`) |
| `localhost:8000` / `localhost:9324` | DynamoDB Local / ElasticMQ (SQS) |

| AWS service | Local equivalent in `docker-compose.yml` |
|---|---|
| ALB | nginx `gateway` with the same path rules ([default.conf](infra/local/nginx/default.conf)) |
| ECS services | one container per service, the same images pushed to ECR |
| RDS PostgreSQL | `postgres` (database and least-privilege role per service, created by [init-databases.sh](infra/local/postgres/init-databases.sh)) |
| DynamoDB | `dynamodb` (DynamoDB Local) |
| EventBridge | `eventbridge` emulator ([tools/eventbridge-local](tools/eventbridge-local)), reading the same `rules.json` as Terraform |
| SQS and DLQs | `elasticmq` ([elasticmq.conf](infra/local/elasticmq/elasticmq.conf)) |
| Lambda | `partner-event-processor` on the official `public.ecr.aws/lambda/nodejs:24` image (Runtime Interface Emulator) |
| Secrets Manager | `.env` variables |
| CloudWatch | `docker compose logs -f <service>` (JSON lines) |

### Everyday commands

```bash
docker compose logs -f activity-service analytics-service   # follow logs
docker compose restart recommendation-service                # restart one service
docker compose down                                          # stop (keeps data)
docker compose down -v                                       # stop and delete all data
```

### Troubleshooting

- **A port is already in use:** set `GATEWAY_PORT`, `POSTGRES_PORT` and so on in `.env`.
- **The build stops with an npm `ETIMEDOUT` / `ECONNRESET`:** the connection to the npm registry dropped. Run the command again; downloaded packages stay in BuildKit's cache, so a retry only fetches what is missing.
- **Services restart while Postgres initialises:** they retry automatically. The first start runs the migrations.
- **No recommendations yet:** they are generated asynchronously a few seconds after enough history exists. On an activity page, *Demo tools → Backfill sample history* imports 14 days instantly. Then click *Refresh suggestions*.
- **Apple Silicon:** all base images are multi-arch.

---

## 4. Developer guide

```
habitloop/
├── packages/
│   ├── contracts/          # framework-free event catalogue, DTO shapes, schedule & time-zone helpers
│   ├── common/             # shared NestJS infrastructure (auth, events, outbox, RLS, logging, health)
│   └── ui/                 # reusable Lit web components
├── services/               # user, activity, challenge, integration, analytics, recommendation (NestJS)
├── lambdas/partner-event-processor/
├── frontend/web/           # SvelteKit 3 BFF
├── tools/
│   ├── eventbridge-local/  # EventBridge emulator for local development
│   └── seed/               # demo data loader
├── infra/
│   ├── events/rules.json   # event routing (local + Terraform)
│   ├── local/              # nginx, Postgres init, ElasticMQ config
│   ├── terraform/          # AWS infrastructure (modules + environments/dev)
│   └── scripts/            # push-images, deploy, destroy
├── docs/                   # design spec, API docs, walkthrough, diagrams, cloud deployment
└── docker-compose.yml
```

```bash
npm ci                    # install all workspaces (Node 24+)
npm run build             # build every package, service, the Lambda and the web app
npm test                  # run all unit tests
npm run typecheck -w @habitloop/web
```

- Each NestJS service is ESM (TypeScript 6 compiles legacy decorators for DI) and is started with `node dist/main.js`. Its configuration is in [service-specifications.md §1.2](docs/design/service-specifications.md#12-common-environment-variables).
- Regenerate the Postman collection and environments with `node docs/api/tools/generate-postman.mjs`, and the draw.io source of the network diagram (`network-architecture.drawio`) with `node docs/diagrams/generate-network-diagram.mjs`. The OpenAPI files in `docs/api/openapi` are exports of each service's `/api/<service>/docs-json`.

---

## 5. Testing and verification

| Level | What | Result |
|---|---|---|
| Unit tests (`npm test`) | contracts 10 · common 3 · user 8 · activity 9 · challenge 61 · integration 62 · analytics 112 · recommendation 107 · Lambda 42 · EventBridge emulator 60 | **474 passing** |
| Service integration | each service against real PostgreSQL 17, DynamoDB Local or ElasticMQ, with real JWTs, tenant isolation, RLS and idempotency | passing |
| Docker Compose | clean export of the repository → `docker compose up -d --build` → demo seed: all 13 containers up with every health check green, no restarts, no error-level log lines | passing |
| Full system | on that stack: queues drained, DLQs empty, recommendations of every type, leaderboards, private-challenge visibility, wearable events normalised by the Lambda and turned into check-ins, no failed EventBridge deliveries | 16/16 checks |
| API | [Postman collection](docs/api/HabitLoop.postman_collection.json) run with Newman against that stack | 41 requests, **74/74 tests** |
| UI | automated browser walkthrough (headless Edge) of the end-to-end scenario against that stack; it also produced the [walkthrough screenshots](docs/walkthrough.md) | 23/23 steps, no console errors |
| Security regression | spoofed `X-Forwarded-For`, per-client throttling through the BFF, refresh-token replay after logout, join-code guessing, member search, private leaderboards, stream cap, invalid dates, cross-site form posts | all passing |
| Infrastructure | `terraform fmt -check`, `validate`, `terraform test` (mocked providers, whole-stack plan) | passing |

The service-integration, full-system, UI and security checks were run with scripts kept outside the repository (they
drive the emulators and a local browser directly). The Postman collection reproduces the API checks:
`npx newman run docs/api/HabitLoop.postman_collection.json -e docs/api/HabitLoop.local.postman_environment.json`.

---

## 6. Limitations and next steps

- The Terraform stack is validated offline but has not been applied to an AWS account yet, so the deployment
  evidence consists of the verified local equivalent and the Terraform checks; AWS console screenshots follow a real
  `deploy.sh` run.
- Partner OAuth is simulated: connecting issues a per-connection signing secret, and providers are mocks with realistic payloads.
- No email delivery. Invites appear in the in-app inbox.
- Recommendation acceptance and dismissal publish events best-effort, since DynamoDB has no outbox. A DynamoDB Streams-based outbox would make this exactly as reliable as the Postgres services.
- Next steps: AWS WAF on CloudFront, OpenTelemetry tracing (SvelteKit and Nest both support it), per-tenant usage quotas, and push notifications for reminders.

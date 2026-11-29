# recommendation-service

Suggests better **timing**, **frequency** and **weekdays** for a user's habits (flow step 7) and applies an accepted
suggestion to the activity. Port `3006`, Swagger UI at `/api/recommendations/docs`
(JSON: `/api/recommendations/docs-json`), data in DynamoDB `habitloop-recommendations`.

```
analytics-service ──(ActivityStatsDto)──┐
                                         ├──► engine  recommend(stats, activity) ──► Candidate[]
activity-service ───(ActivityDto)───────┘                         │
                                                                  ▼
SQS: AnalyticsUpdated, ActivityScheduleChanged/Completed/Archived ► lifecycle ◄── REST (list / refresh / accept / dismiss)
                                                                  │
                                           DynamoDB ◄─────────────┴──────────► EventBridge (Recommendation*)
```

## Layout

| Path | Purpose |
|---|---|
| `src/engine/` | **Pure** recommendation engine (no I/O, no clock): `recommend`, `fingerprint`, `currentMatches` |
| `src/recommendations/recommendations.service.ts` | Lifecycle: generate / refresh / expire / accept / dismiss |
| `src/recommendations/event-handlers.ts` | SQS handlers (public methods, idempotent) |
| `src/store/` | `RecommendationRepository` port + DynamoDB implementation |
| `src/clients/gateways.ts` | `ActivityGateway` / `AnalyticsGateway` ports + HTTP implementations (`ServiceClient`) |
| `src/controllers.ts`, `src/dto/` | REST API + Swagger models |
| `src/__tests__/` | `node:test` unit tests (engine, lifecycle, handlers, HTTP) |

## The engine (spec 8.2)

Input: `ActivityStatsDto` (histograms, the last 60 completion minutes, last-14-day counts) and the current
`ActivityDto`. The activity's schedule is authoritative (the schedule inside the stats may lag). Output: **at most one
candidate per type** - `TIMING`, `FREQUENCY`, `DAYS` - each with title, message, `current` / `suggested` (only the
schedule fields that change), `confidence` (0..1, 2 decimals), completion rates and `evidence`.

All thresholds live in `DEFAULT_THRESHOLDS` (`engine/types.ts`) and can be overridden per call.

### TIMING - "do it when you actually do it"

1. Needs >= 4 logs and >= 3 DONE.
2. Densest **90-minute window** over the recent DONE minutes. The clock is circular, so 23:30 and 00:15 share a window.
   `windowShare = inWindow / recentDone` must be >= 0.6. (Ties: tighter cluster, then earlier start.)
3. `suggested = round15(median(minutes in window))`. It must differ from `preferredTime` by >= 45 minutes (circular),
   and at most 40 % of the completions may lie within +-45 minutes of the current time.
4. `confidence = clamp(0.35 + 0.4*windowShare + 0.25*min(1, n/14), 0, 0.95)` where `n = done + missed`;
   `expected = min(0.95, (done + missed*windowShare*0.5) / n)`.

Evidence: `windowStart/windowEnd` (first/last completion of the window), `doneInWindow`, `missedAtCurrent`
(misses logged in the hour of the current preferred time).

### FREQUENCY

* **DAILY -> WEEKLY**: >= 7 logs in the last 14 days and a 14-day rate < 50 % -> WEEKLY on the `K` strongest weekdays,
  `K = clamp(round(7*rate14) + 1, 3, 5)`, ranked by the Laplace-smoothed weekday success `(done+1)/(done+missed+2)`
  (ties: Monday-first). `current` completion rate is the 14-day rate.
  `confidence = clamp(0.40 + 0.30*min(1,(0.5-rate14)/0.5) + 0.25*min(1,logs14/14), 0, 0.90)`,
  `expected = max(rate14, Laplace rate of the chosen weekdays)` capped at 0.95.
* **WEEKLY level-up**: >= 8 logs, rate >= 85 % and fewer than 7 days -> add the strongest unscheduled weekday
  (adding the last missing day turns the schedule into DAILY).
  `confidence = clamp(0.35 + 0.35*min(1,(rate-0.85)/0.15) + 0.25*min(1,logs/20), 0, 0.90)`;
  `expected` is `null` - a level-up is a stretch goal, no uplift is promised.

### DAYS (WEEKLY schedules)

A scheduled weekday with >= 3 samples and >= 70 % misses is swapped for the best unscheduled weekday, or dropped when
none looks better (a replacement needs a smoothed rate >= 0.5, i.e. no worse than "unknown"; ties prefer the weekday
closest to the weak one - the smallest change to the routine). One change at a time: the worst weekday goes first. A
schedule is never emptied. `confidence = clamp(0.30 + 0.35*missShare + 0.20*min(1,samples/6) + 0.10*replacementRate, 0, 0.90)`.

Messages are human readable and carry the evidence, e.g.
`Move "Morning Run" to 07:30` / *"10 of your 12 recent completions of "Morning Run" happened between 07:15 and 07:45,
but it is scheduled for 06:00 ..."*

### Fingerprint

`${activityId}:${type}:${stable JSON of suggested}` (keys and `daysOfWeek` sorted). It identifies "the same
suggestion" across engine runs while confidence, counts and texts drift.

## Lifecycle (spec 8.3)

`generateFor(tenant, user, activityId)` - serialized per activity inside a process, idempotent:

| Situation | Result |
|---|---|
| activity gone / not `ACTIVE` | all its `PENDING` -> `EXPIRED` |
| `PENDING` whose fingerprint is no longer proposed | `EXPIRED` |
| candidate equals a `PENDING` fingerprint | refreshed in place (same id; written only if something changed) |
| candidate equals a `DISMISSED` fingerprint younger than the cool-down (7 days) | suppressed |
| new candidate | `PENDING` + `RecommendationGenerated` |
| duplicate `PENDING` fingerprints (cross-process race) | oldest kept, others expired |

`accept`: `PUT /api/activities/:id/schedule` with **the user's own JWT** and `{...suggested, reason: 'RECOMMENDATION',
recommendationId}`. On any upstream failure nothing changes (stays `PENDING`) and the upstream status is returned
(4xx as-is, 5xx/unreachable -> 502). On success: `ACCEPTED` + `respondedAt`, sibling `PENDING` recommendations whose
`current` no longer matches the returned schedule are expired, `RecommendationAccepted` is published, the body is
`{ recommendation, activity }`. `409` unless `PENDING`.

`dismiss`: `DISMISSED` + `RecommendationDismissed` (optional `reason`); `409` unless `PENDING`.

Expiring and dismissing use a conditional write (`status = PENDING`), so they never overwrite a concurrent change. Accepting
writes unconditionally: the schedule change has already been applied upstream and must be recorded.
Closed recommendations get a DynamoDB `ttl` (`RECOMMENDATION_HISTORY_RETENTION_DAYS`, default 90). Events are
published best-effort: a bus outage is logged (`event.publish_failed`) and never fails the user's action.

### Triggers

| Trigger | Effect |
|---|---|
| `AnalyticsUpdated` with `activityId` | `generateFor` |
| `ActivityScheduleChanged` | expire `PENDING` whose `current` no longer matches the new schedule |
| `ActivityCompleted` / `ActivityArchived` | expire all `PENDING` of the activity |
| `POST /api/recommendations/refresh` | `generateFor` every `ACTIVE` activity (+ expire those of inactive ones) |

Processed event ids are stored as `EVT#recommendation-service#<eventId>` (TTL 30 days); a failed handler is not
recorded, so SQS redelivers it (then DLQ).

## Storage

Table `habitloop-recommendations` (`PK`, `SK` strings, TTL attribute `ttl`):

| Item | PK | SK |
|---|---|---|
| Recommendation (`RecommendationDto` + `tenantId`, `userId`, `fingerprint`, `ttl?`) | `T#<tenant>#U#<user>` | `R#<recommendationId>` |
| Processed event | `EVT#recommendation-service#<eventId>` | `EVT` |

The partition key contains tenant and user, so a user can only ever read or change their own recommendations.

## API (`/api/recommendations`)

| Method & path | Response |
|---|---|
| `GET /` `?status=PENDING\|ACCEPTED\|DISMISSED\|EXPIRED\|all` (default `PENDING`), `?activityId=` | `RecommendationDto[]` - PENDING by confidence desc then newest; history by last change |
| `GET /:id` | `RecommendationDto` |
| `POST /refresh` | `RecommendationDto[]` (PENDING) |
| `POST /:id/accept` | `{ recommendation, activity }` |
| `POST /:id/dismiss` `{ reason? }` | `RecommendationDto` |

## Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `3006` | |
| `DYNAMODB_TABLE` | `habitloop-recommendations` | |
| `DYNAMODB_CREATE_TABLES` | `false` | `true` locally: create the table (+ TTL) if missing |
| `AWS_REGION`, `AWS_ENDPOINT_URL_DYNAMODB` / `_SQS` / `_EVENTBRIDGE` | `us-east-1`, unset | emulator endpoints locally |
| `ACTIVITY_SERVICE_URL` / `ANALYTICS_SERVICE_URL` | `http://activity-service:3002` / `http://analytics-service:3005` | |
| `SQS_QUEUE_URL` | unset | consumer queue (no consumer without it) |
| `SQS_WAIT_TIME_SECONDS` / `SQS_MAX_MESSAGES` | `20` / `10` | long polling |
| `EVENT_BUS_NAME` / `EVENTS_ENABLED` | `habitloop-events` / `true` | publishing |
| `JWKS_URL`, `INTERNAL_API_TOKEN` | `http://user-service:3001/.well-known/jwks.json`, dev token | auth (the token is mandatory when `NODE_ENV=production`) |
| `RECOMMENDATION_DISMISS_COOLDOWN_DAYS` | `7` | |
| `RECOMMENDATION_HISTORY_RETENTION_DAYS` | `90` | |
| `UPSTREAM_TIMEOUT_MS` | `5000` | |

## Develop

```
npm run build -w @habitloop/recommendation-service
npm run test  -w @habitloop/recommendation-service
```

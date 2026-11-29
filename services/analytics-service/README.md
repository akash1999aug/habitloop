# Analytics Service

Aggregates completion trends, streaks, cohort insights and challenge progress into **Amazon DynamoDB**
(step 6 of the end-to-end flow) and pushes live updates to dashboards over Server-Sent Events.

## How it works

```
activity / challenge / user events ──► EventBridge rule ──► SQS analytics-service-queue
        ──► handlers ──► DynamoDB habitloop-analytics ──► AnalyticsUpdated ──► recommendation-service
                                     │
                                     └─► SUMMARY.version++ ──► GET /api/analytics/stream (SSE) ──► web dashboard
```

All aggregates are **recomputed from day items** (never incremented), so duplicate or out-of-order events are
harmless (idempotent by construction). Processed event ids are also recorded (`EVT#analytics-service#<id>`,
30-day TTL) to skip redundant work. Only `SUMMARY.version` is an atomic counter.

## Single-table key design (`habitloop-analytics`, PK/SK strings, TTL attribute `ttl`)

| Item | PK | SK |
|---|---|---|
| Activity stats (counts, streaks, hour/weekday histograms, recent completions) | `T#<tenant>#U#<user>` | `A#<activityId>` |
| Activity day (status, minute, weekday, source) | `T#<tenant>#U#<user>#A#<activityId>` | `D#<yyyy-mm-dd>` |
| User day (one `A_<activityId>` attribute per activity) | `T#<tenant>#U#<user>` | `DAY#<yyyy-mm-dd>` |
| User summary (totals, overall streak, version, last event) | `T#<tenant>#U#<user>` | `SUMMARY` |
| Cohort member | `T#<tenant>#COHORTS` | `W#<isoWeek>#U#<user>` |
| Challenge meta / participant progress | `T#<tenant>#C#<challengeId>` | `META` / `P#<user>` |
| Processed event marker | `EVT#analytics-service#<eventId>` | `EVT` |

Every data partition key starts with the tenant (`T#<tenant>…`) taken from the verified JWT or the event, so tenants
cannot read each other's data; only the processed-event markers (`EVT#…`) are keyed by consumer and event id. Id
segments are validated so a crafted id can't inject the `#` separator.

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/analytics/me/summary` | totals, streaks, per-activity stats |
| `GET /api/analytics/me/trends?days=30` | daily done/missed series (7–180 days) |
| `GET /api/analytics/activities/:id` | stats + histograms for one activity |
| `GET /api/analytics/challenges/:id/leaderboard` | challenge ranking (PRIVATE challenges: owner and active participants only) |
| `GET /api/analytics/cohorts?weeks=8` | retention by signup week |
| `GET /api/analytics/stream` | SSE `connected` / `analytics.updated` / `heartbeat` (at most `STREAM_MAX_PER_USER` open streams per user and service instance, 429 beyond; the counter is in memory) |
| `GET /internal/tenants/:t/users/:u/activities[/:a/stats]` | stats for the Recommendation Service |

Swagger UI: `/api/analytics/docs`.

## Configuration

`PORT` (3005), `DYNAMODB_TABLE` (`habitloop-analytics`), `DYNAMODB_CREATE_TABLES` (false; true locally),
`STREAM_POLL_MS` (2000), `STREAM_HEARTBEAT_MS` (15000), `STREAM_MAX_PER_USER` (5), `SQS_QUEUE_URL`,
`EVENT_BUS_NAME`, `JWKS_URL`, `INTERNAL_API_TOKEN`, `AWS_REGION` and the `AWS_ENDPOINT_URL_*` overrides for the
local emulators.

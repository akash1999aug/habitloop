# HabitLoop API documentation

Every microservice publishes an **OpenAPI 3** document generated from its code. Its Swagger UI is reachable
through the gateway, locally on `http://localhost:8080` and in AWS on the CloudFront URL.

| Service | Swagger UI | OpenAPI JSON (live) | Spec file |
|---|---|---|---|
| User Service: auth, tenants, profiles | `/api/users/docs` | `/api/users/docs-json` | [openapi/user-service.json](openapi/user-service.json) |
| Activity Service: habits, schedules, logs | `/api/activities/docs` | `/api/activities/docs-json` | [openapi/activity-service.json](openapi/activity-service.json) |
| Challenge Service: challenges, invites, feed | `/api/challenges/docs` | `/api/challenges/docs-json` | [openapi/challenge-service.json](openapi/challenge-service.json) |
| Integration Service: partners, webhooks | `/api/integrations/docs` | `/api/integrations/docs-json` | [openapi/integration-service.json](openapi/integration-service.json) |
| Analytics Service: trends, streaks, cohorts, SSE | `/api/analytics/docs` | `/api/analytics/docs-json` | [openapi/analytics-service.json](openapi/analytics-service.json) |
| **Recommendation Service**: timing and frequency suggestions | `/api/recommendations/docs` | `/api/recommendations/docs-json` | [openapi/recommendation-service.json](openapi/recommendation-service.json) |

## Postman collection

- [HabitLoop.postman_collection.json](HabitLoop.postman_collection.json): 41 requests in 7 folders.
  - It is an executable walkthrough of the whole platform, with assertions on every request.
  - It creates its own tenant, captures tokens and ids into collection variables, polls asynchronous steps (analytics, recommendations, wearable processing) and signs a partner webhook with HMAC-SHA256 in a pre-request script.
- Environments: [local](HabitLoop.local.postman_environment.json) (`http://localhost:8080`) and [AWS](HabitLoop.aws.postman_environment.json) (CloudFront URL).
- Run from the command line:

  ```bash
  npx newman run docs/api/HabitLoop.postman_collection.json -e docs/api/HabitLoop.local.postman_environment.json
  # latest run against docker compose: 41 requests (polling steps repeat until the async pipeline has caught up), 74 tests, 0 failures
  ```

- Regenerate it with `node docs/api/tools/generate-postman.mjs`.

## Conventions

| Topic | Convention |
|---|---|
| Base path | `/api/<area>/…`, routed by path on the ALB / nginx gateway. `/internal/*` routes are service-to-service only and are never routed by the gateway or ALB (the OpenAPI files list them for reference only). |
| Authentication | `Authorization: Bearer <accessToken>` from `POST /api/auth/login` or `/register`. The token is an RS256 JWT (15 min) with claims `sub`, `tid` (tenant), `tslug`, `role`, `name`, `email`, `tz`. Renew it with `POST /api/auth/refresh` (rotating refresh token). Public keys: `/.well-known/jwks.json` on the User Service. |
| Tenancy | The tenant always comes from the token. Resources of other tenants or users return **404**. |
| Validation | Unknown fields are rejected (`400`). Ids are UUIDs, dates `YYYY-MM-DD`, times `HH:mm`, and time zones are IANA names. |
| Throttling | Failed sign-ins: `429` after 10 attempts per client address + tenant + e-mail within 5 minutes (a successful sign-in resets the count). Join codes: `429` after 10 invalid codes per client address + tenant. Live-update streams: `429` beyond 5 open streams per user and service instance. IPv6 clients count per /64; the counters are per service instance. |
| Errors | `{ "statusCode": 409, "error": "Conflict", "message": "…" \| ["…"], "requestId": "…", "path": "/api/…", "timestamp": "…" }` |
| Tracing | Send or receive `x-request-id`. It is propagated to downstream calls and events. |
| Webhooks | `POST /api/integrations/webhooks/{provider}/{connectionId}` with `x-habitloop-timestamp` (unix seconds, ±300 s) and `x-habitloop-signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<rawBody>")>`. Responses: `202` accepted, `200` duplicate, `401` bad signature, `409` disconnected. |

## Recommendation Service endpoints

| Method and path | Description |
|---|---|
| `GET /api/recommendations?status=PENDING\|ACCEPTED\|DISMISSED\|EXPIRED\|all` | list your recommendations (default PENDING, sorted by confidence); optional `activityId=<uuid>` filter |
| `GET /api/recommendations/{id}` | one recommendation with its evidence (hour/weekday histograms, window, sample size) |
| `POST /api/recommendations/refresh` | regenerate suggestions for all your active activities now |
| `POST /api/recommendations/{id}/accept` | apply the suggested schedule through the Activity Service; returns `{ recommendation, activity }`. `409` if it is no longer pending |
| `POST /api/recommendations/{id}/dismiss` | `{ reason? }`. Dismissed suggestions are suppressed for 7 days |

Example recommendation:

```json
{
  "type": "TIMING",
  "status": "PENDING",
  "activityName": "Morning Run",
  "title": "Move \"Morning Run\" to 07:15",
  "message": "11 of your 12 recent completions of \"Morning Run\" happened between 07:05 and 07:19, but it is scheduled for 06:00 …",
  "current": { "preferredTime": "06:00" },
  "suggested": { "preferredTime": "07:15" },
  "confidence": 0.95,
  "currentCompletionRate": 0.8,
  "expectedCompletionRate": 0.89,
  "evidence": { "sampleSize": 15, "doneCount": 12, "missedCount": 3, "windowStart": "07:05", "windowEnd": "07:19", "hourDone": ["…24 buckets"], "dowDone": ["…7 buckets"] }
}
```

## Event catalogue

The asynchronous API (EventBridge `detail-type`s, payloads and routing) is documented in the
[README](../../README.md#23-microservice-interactions) and [service specifications §2](../design/service-specifications.md#2-event-routing-single-source-of-truth-infraeventsrulesjson).
The TypeScript payload types are in [packages/contracts/src/events.ts](../../packages/contracts/src/events.ts).

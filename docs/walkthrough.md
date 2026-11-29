# User walkthrough: end-to-end scenario

This walkthrough follows the scenario from the case study brief:

> user registers → creates an Activity → marks it missed / done / completed → views analytics →
> visits the Recommendations page → sees and accepts a personalised timing recommendation

It then continues through the community and integration features: joining a challenge, connecting a wearable,
and watching the dashboard update live from a device event.

Each step shows what the user does and what happens behind the scenes across the microservices. Every
screenshot was captured by an automated browser run (headless Edge) against the system running locally.

**Before you start:**

```bash
docker compose up -d --build
docker compose --profile seed run --rm seed     # demo community: habitloop-demo / join code DEMO2026
```

Open http://localhost:8080. To watch the events flow while you click, keep http://localhost:4010/events open
in another tab; it is the local EventBridge explorer.

---

## 1. Register and join a community

| Sign-in page | Create account (join a community) |
|---|---|
| ![Sign in](screenshots/walkthrough/01-onboarding-sign-in.png) | ![Register](screenshots/walkthrough/02-register-join-community.png) |

Choose **Create account → Join a community** and fill in:
- community `habitloop-demo`, join code `DEMO2026`
- name, email and password
- time zone (detected automatically)

**Behind the scenes:**
- The `register` **form action** in the SvelteKit BFF calls `POST /api/auth/register` on the **User Service**.
- The User Service verifies the join code, hashes the password with scrypt and creates the user inside the tenant. The tenant tables are protected by Postgres Row-Level Security.
- It issues an RS256 access token and a rotating refresh token, which the BFF stores in **httpOnly cookies**.
- `UserRegistered` goes through the transactional outbox → EventBridge → the analytics SQS queue → cohort membership.

## 2. Create an activity

![First habit](screenshots/walkthrough/03-first-habit.png)

The onboarding step suggests habits. Pick **Morning Run · 06:00** and create it.

**Behind the scenes:**
- The **Activity Service** stores the activity with its schedule rule: DAILY at 06:00 in Asia/Kolkata, target 5 km.
- It publishes `ActivityCreated`, and Analytics creates the activity's statistics item in DynamoDB.

![Dashboard after onboarding](screenshots/walkthrough/04-dashboard-welcome.png)

The dashboard shows today's agenda, the KPI tiles, the 14-day trend and the **Live** indicator. Live means
the browser holds an `EventSource('/stream')` connection, which the BFF proxies to the Analytics Service's
SSE endpoint.

A second activity is created on the **Activities** page with the `create` form action:

![Activities](screenshots/walkthrough/05-activities.png)

## 3. Mark it missed, done and completed

![Activity detail with history](screenshots/walkthrough/06-activity-detail-history.png)

On the *Morning Run* page:

1. **Demo tools → Backfill sample history** imports 14 days of realistic history in one batch: usually done around 07:15, sometimes missed at the scheduled 06:00.
2. **Record an occurrence:** yesterday → **Missed**.
3. **Today → ✓ Done**. The button updates instantly (optimistic rune state) and a toast confirms it.

The heatmap and the *"When you complete it"* chart show the pattern straight away: completions cluster at 07:00
while the habit is scheduled at 06:00.

**Behind the scenes:**
- Each log is upserted for its local day: one outcome per activity per day, in the activity's time zone.
- Each log publishes `ActivityLogged` through the outbox.
- Analytics recomputes streaks, histograms and trends from its DynamoDB day items, which keeps it idempotent, and bumps the user's summary version.
- The SSE stream pushes `analytics.updated`, and the page refreshes its data.

Then open **Read 20 pages** and click **✓ Mark completed**. This means the habit goal is achieved:

![Activity completed](screenshots/walkthrough/07-activity-completed.png)

`ActivityCompleted` updates analytics, and the Recommendation Service expires any pending suggestions for that
activity.

![Dashboard after logging](screenshots/walkthrough/08-dashboard-after-logging.png)

## 4. View analytics

![Analytics](screenshots/walkthrough/09-analytics.png)

The analytics page shows:
- completion rate for the chosen range, current and best streak, and total check-ins
- daily done vs missed with a completion-rate line
- consistency per activity, time of day, weekdays and challenge standings
- **community cohorts**: retention by signup week across the tenant

All of it comes from the **Analytics Service** DynamoDB table (`GET /api/analytics/me/summary`, `/me/trends`,
`/cohorts`, `/challenges/:id/leaderboard`).

## 5. Visit Recommendations and accept the personalised timing suggestion

![Recommendations](screenshots/walkthrough/10-recommendations.png)

The **Recommendation Service** reacted to `AnalyticsUpdated`. It pulled the activity's statistics from
Analytics and the schedule from Activity, ran its engine, and stored a **TIMING** recommendation:

> **Move "Morning Run" to 07:15**: 11 of your 12 recent completions happened between 07:05 and 07:19, but it
> is scheduled for 06:00 … could lift your completion rate from 80% to 89%. *Confidence 95%.*

The evidence chart shows completions by hour, with the current slot (06) and the suggested slot (07)
highlighted. Click **✓ Accept & update schedule**:

![Recommendation accepted](screenshots/walkthrough/11-recommendation-accepted.png)

**Behind the scenes:**
- The `accept` form action → `POST /api/recommendations/:id/accept`.
- The Recommendation Service calls `PUT /api/activities/:id/schedule` on the Activity Service, forwarding the user's JWT, with `{ preferredTime: "07:15", reason: "RECOMMENDATION" }`.
- The Activity Service saves the new schedule and publishes `ActivityScheduleChanged`.
- The recommendation is marked **ACCEPTED** (`RecommendationAccepted`), and the activity now reads **Daily at 07:15** everywhere.

## 6. Join a community challenge

![Challenges](screenshots/walkthrough/12-challenges-discover.png)

The challenge feed lists public challenges in the community, your challenges, invites (accept or decline) and
the community feed. Click **Join** on *10K Steps Sprint*.

**Behind the scenes:**
- The **Challenge Service** creates your own *Sprint steps* activity through the Activity Service. If its local transaction failed, it would archive that activity again (compensation).
- It records your participation and publishes `ChallengeJoined`.
- Analytics adds you to the leaderboard. Each first DONE log on that challenge activity (the one created when you joined) appears in the feed as a check-in; logs on other activities do not count.

![Challenge detail](screenshots/walkthrough/13-challenge-detail.png)

## 7. Connect a wearable and watch the dashboard update live

![Integrations](screenshots/walkthrough/14-integrations.png)

1. On **Integrations**, click *Connect…* on **FitPulse Band**, map **Steps → Sprint steps**, set the threshold to 10,000 and click **Authorize & connect** (OAuth is simulated; you receive a webhook signing secret).
2. Choose *Steps*, enter **11,250** and click **⌚ Send device event**.

**Behind the scenes (steps 3–6 of the case study's end-to-end flow):**
- The Integration Service builds a FitPulse-format payload, signs it (HMAC-SHA256 over timestamp and body) and calls its own public webhook.
- The webhook verifies the signature and replay window, stores the raw event in **RDS** (status RECEIVED) and publishes `PartnerEventReceived`.
- An **EventBridge** rule invokes the **Lambda** `partner-event-processor`. It validates the payload, normalises it (units, timestamps), enriches it (local day, mapped activity, threshold) and emits `PartnerEventNormalized`.
- From there it fans out:
  - The Activity Service creates a **DONE** log with source INTEGRATION (idempotent on the raw event id).
  - The Integration Service marks the event **NORMALIZED** (`steps 11250 ≥ 10000 ✓ (mapped)`).
  - Analytics updates the leaderboard and streaks, then **SSE** pushes the update to the open dashboard. A *"Wearable sync"* toast appears without a page reload.

![Event processed](screenshots/walkthrough/15-integrations-event-processed.png)

![Dashboard with the device-synced check-in](screenshots/walkthrough/16-dashboard-device-sync.png)

The dashboard's *Recent activity* lists the check-in with a **⌚ device** badge, and the community feed shows the
challenge check-in.

## 8. Mobile

![Mobile dashboard](screenshots/walkthrough/17-dashboard-mobile.png)

The layout and the Lit components adapt down to 320 px.

---

### Reproducing this walkthrough over the API

The same scenario, register → activity → missed/done/completed → analytics → recommendation accepted →
challenge → wearable webhook, is automated in the Postman collection:

```bash
npx newman run docs/api/HabitLoop.postman_collection.json -e docs/api/HabitLoop.local.postman_environment.json
```

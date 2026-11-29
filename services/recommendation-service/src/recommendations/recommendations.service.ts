import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EventPublisher, errorMessage, getLogger, requestContext } from '@habitloop/common';
import {
  DetailTypes,
  EventSources,
  RecommendationStatus,
  ActivityStatus,
  newEvent,
  type ActivityDto,
  type ActivitySchedule,
  type DetailType,
  type RecommendationDto,
} from '@habitloop/contracts';
import { ActivityGateway, AnalyticsGateway } from '../clients/gateways.js';
import { currentMatches, fingerprint, recommend, stableJson, type Candidate } from '../engine/index.js';
import { RecommendationRepository } from '../store/recommendation.repository.js';
import { KeyedMutex } from '../util/keyed-mutex.js';
import { comparePending, sortRecommendations, toDto, type StoredRecommendation } from './model.js';

export const RECOMMENDATION_OPTIONS = Symbol('HL_RECOMMENDATION_OPTIONS');

export interface RecommendationOptions {
  /** A dismissed suggestion is not proposed again for this many days. */
  dismissCooldownDays: number;
  /** Closed recommendations are deleted (DynamoDB TTL) this many days after they were closed. */
  historyRetentionDays: number;
  /** Name used as `producer` of published events. */
  producer: string;
  /** Test seam. */
  now?: () => Date;
}

/** The caller of `accept` - `token` is forwarded to the activity-service. */
export interface Actor {
  tenantId: string;
  userId: string;
  token: string;
}

export interface AcceptResult {
  recommendation: RecommendationDto;
  activity: ActivityDto;
}

export type StatusFilter = RecommendationStatus | 'all';

const DAY_MS = 86_400_000;
/** How many activities are analysed in parallel by `refreshAll`. */
const REFRESH_CONCURRENCY = 4;

/**
 * Recommendation lifecycle (spec 8.3):
 *
 *   engine candidate (new fingerprint)          -> PENDING            + RecommendationGenerated
 *   engine candidate (PENDING, same fingerprint) -> refreshed in place (metrics / text)
 *   engine candidate (DISMISSED < cooldown)      -> suppressed
 *   PENDING whose fingerprint disappeared        -> EXPIRED
 *   activity not ACTIVE / gone                   -> all its PENDING -> EXPIRED
 *   accept  (PENDING) -> schedule applied upstream -> ACCEPTED + RecommendationAccepted
 *   dismiss (PENDING)                              -> DISMISSED + RecommendationDismissed
 *
 * All operations are keyed by `(tenantId, userId)`: the repository partitions on it, so one user can never read or
 * change another user's recommendations.
 */
@Injectable()
export class RecommendationsService {
  private readonly logger = getLogger('RecommendationsService');
  private readonly locks = new KeyedMutex();

  constructor(
    @Inject(RecommendationRepository) private readonly repo: RecommendationRepository,
    @Inject(ActivityGateway) private readonly activities: ActivityGateway,
    @Inject(AnalyticsGateway) private readonly analytics: AnalyticsGateway,
    @Inject(EventPublisher) private readonly publisher: EventPublisher,
    @Inject(RECOMMENDATION_OPTIONS) private readonly options: RecommendationOptions,
  ) {}

  // ---- queries ---------------------------------------------------------------------------------

  async list(tenantId: string, userId: string, filter: { status?: StatusFilter; activityId?: string } = {}): Promise<RecommendationDto[]> {
    const status = filter.status ?? RecommendationStatus.PENDING;
    const items = await this.repo.list(tenantId, userId, {
      ...(status === 'all' ? {} : { status }),
      ...(filter.activityId ? { activityId: filter.activityId } : {}),
    });
    return sortRecommendations(items.map(toDto));
  }

  async get(tenantId: string, userId: string, id: string): Promise<RecommendationDto> {
    return toDto(await this.require(tenantId, userId, id));
  }

  // ---- generation ------------------------------------------------------------------------------

  /** Regenerates the recommendations of every ACTIVE activity of a user; returns all PENDING ones. */
  async refreshAll(tenantId: string, userId: string): Promise<RecommendationDto[]> {
    const active = await this.activities.listActive(tenantId, userId);
    const mine = active.filter((a) => a.status === ActivityStatus.ACTIVE && a.userId === userId);

    // PENDING recommendations of activities that are no longer ACTIVE (paused, completed, archived, deleted)
    const activeIds = new Set(mine.map((a) => a.id));
    const pending = await this.repo.list(tenantId, userId, { status: RecommendationStatus.PENDING });
    const orphaned = [...new Set(pending.map((r) => r.activityId))].filter((id) => !activeIds.has(id));
    for (const activityId of orphaned) await this.expireStale(tenantId, userId, activityId);

    const failures: unknown[] = [];
    for (let i = 0; i < mine.length; i += REFRESH_CONCURRENCY) {
      const batch = mine.slice(i, i + REFRESH_CONCURRENCY);
      const results = await Promise.allSettled(batch.map((a) => this.generateWith(tenantId, userId, a.id, async () => a)));
      for (const r of results) if (r.status === 'rejected') failures.push(r.reason);
    }
    if (failures.length > 0) {
      this.logger.event('recommendation.refresh_partial_failure', { failed: failures.length, total: mine.length, error: errorMessage(failures[0]) }, 'warn');
      if (failures.length === mine.length) throw failures[0]; // nothing could be analysed: surface the upstream problem
    }
    return this.list(tenantId, userId, { status: RecommendationStatus.PENDING });
  }

  /**
   * Runs the engine for one activity and reconciles the stored recommendations with the result.
   * Returns the activity's PENDING recommendations afterwards.
   */
  generateFor(tenantId: string, userId: string, activityId: string): Promise<RecommendationDto[]> {
    return this.generateWith(tenantId, userId, activityId, () => this.activities.getActivity(tenantId, activityId));
  }

  private generateWith(
    tenantId: string,
    userId: string,
    activityId: string,
    loadActivity: () => Promise<ActivityDto | null>,
  ): Promise<RecommendationDto[]> {
    return this.locks.run(`gen:${tenantId}:${userId}:${activityId}`, async () => {
      const activity = await loadActivity();
      const existing = await this.repo.list(tenantId, userId, { activityId });
      const pending = existing.filter((r) => r.status === RecommendationStatus.PENDING);

      if (!activity || activity.userId !== userId || activity.status !== ActivityStatus.ACTIVE) {
        await this.closeAll(pending, RecommendationStatus.EXPIRED);
        return [];
      }

      const stats = await this.analytics.getActivityStats(tenantId, userId, activityId);
      const candidates = stats ? recommend(stats, activity) : [];
      const wanted = new Map(candidates.map((c) => [fingerprint(activityId, c.type, c.suggested), c]));

      // 1. PENDING whose suggestion disappeared (or duplicates left behind by a race) -> EXPIRED
      const kept = new Map<string, StoredRecommendation>();
      for (const p of [...pending].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        if (wanted.has(p.fingerprint) && !kept.has(p.fingerprint)) kept.set(p.fingerprint, p);
        else await this.close(p, RecommendationStatus.EXPIRED);
      }

      // 2. refresh / suppress / create
      const now = this.now();
      const result: StoredRecommendation[] = [];
      for (const [fp, candidate] of wanted) {
        const current = kept.get(fp);
        if (current) {
          result.push(await this.refresh(current, candidate, activity));
        } else if (this.isSuppressed(existing, fp, now)) {
          this.logger.event('recommendation.suppressed', { activityId, type: candidate.type, reason: 'dismissed-recently' });
        } else {
          result.push(await this.create(tenantId, userId, activity, candidate, fp, now));
        }
      }
      return result.map(toDto).sort(comparePending);
    });
  }

  private isSuppressed(existing: StoredRecommendation[], fp: string, now: Date): boolean {
    const cooldownMs = this.options.dismissCooldownDays * DAY_MS;
    return existing.some(
      (r) =>
        r.status === RecommendationStatus.DISMISSED &&
        r.fingerprint === fp &&
        r.respondedAt !== null &&
        now.getTime() - Date.parse(r.respondedAt) < cooldownMs,
    );
  }

  private async create(
    tenantId: string,
    userId: string,
    activity: ActivityDto,
    c: Candidate,
    fp: string,
    now: Date,
  ): Promise<StoredRecommendation> {
    const stamp = now.toISOString();
    const rec: StoredRecommendation = {
      id: globalThis.crypto.randomUUID(),
      tenantId,
      userId,
      fingerprint: fp,
      activityId: activity.id,
      activityName: activity.name,
      type: c.type,
      status: RecommendationStatus.PENDING,
      title: c.title,
      message: c.message,
      current: c.current,
      suggested: c.suggested,
      confidence: c.confidence,
      currentCompletionRate: c.currentCompletionRate,
      expectedCompletionRate: c.expectedCompletionRate,
      evidence: c.evidence,
      createdAt: stamp,
      updatedAt: stamp,
      respondedAt: null,
    };
    await this.repo.save(rec);
    this.logger.event('recommendation.generated', { recommendationId: rec.id, activityId: rec.activityId, type: rec.type, confidence: rec.confidence });
    await this.publish(DetailTypes.RecommendationGenerated, tenantId, userId, {
      recommendationId: rec.id,
      activityId: rec.activityId,
      type: rec.type,
      title: rec.title,
    });
    return rec;
  }

  /** Same suggestion, fresh numbers: update in place - and skip the write when nothing changed. */
  private async refresh(rec: StoredRecommendation, c: Candidate, activity: ActivityDto): Promise<StoredRecommendation> {
    const next: StoredRecommendation = {
      ...rec,
      activityName: activity.name,
      title: c.title,
      message: c.message,
      current: c.current,
      confidence: c.confidence,
      currentCompletionRate: c.currentCompletionRate,
      expectedCompletionRate: c.expectedCompletionRate,
      evidence: c.evidence,
    };
    if (stableJson(contentOf(next)) === stableJson(contentOf(rec))) return rec;
    next.updatedAt = this.now().toISOString();
    const written = await this.repo.save(next, { ifStatus: RecommendationStatus.PENDING });
    return written ? next : rec; // lost a race with accept/dismiss/expire: leave their result alone
  }

  // ---- expiry ----------------------------------------------------------------------------------

  /**
   * Expires the PENDING recommendations of an activity. Without `schedule` all of them; with the activity's new
   * schedule only those whose `current` no longer matches it. Returns the number of expired recommendations.
   */
  async expireStale(tenantId: string, userId: string, activityId: string, schedule?: ActivitySchedule, exceptId?: string): Promise<number> {
    const pending = await this.repo.list(tenantId, userId, { status: RecommendationStatus.PENDING, activityId });
    const stale = pending.filter((r) => r.id !== exceptId && (!schedule || !currentMatches(r.current, schedule)));
    return this.closeAll(stale, RecommendationStatus.EXPIRED);
  }

  // ---- user actions ----------------------------------------------------------------------------

  /**
   * Applies the suggestion to the activity as the user (`PUT /api/activities/:id/schedule` with their JWT), then marks
   * the recommendation ACCEPTED. When the activity-service refuses or is unavailable the recommendation stays
   * PENDING and the upstream status is propagated to the caller.
   */
  accept(actor: Actor, id: string): Promise<AcceptResult> {
    return this.locks.run(`rec:${id}`, async () => {
      const rec = await this.require(actor.tenantId, actor.userId, id);
      if (rec.status !== RecommendationStatus.PENDING) {
        throw new ConflictException(`Recommendation is ${rec.status.toLowerCase()} and can no longer be accepted`);
      }

      let activity: ActivityDto;
      try {
        activity = await this.activities.applySchedule(actor.token, rec.activityId, {
          ...rec.suggested,
          reason: 'RECOMMENDATION',
          recommendationId: rec.id,
        });
      } catch (err) {
        this.logger.event('recommendation.accept_failed', { recommendationId: rec.id, activityId: rec.activityId, error: errorMessage(err) }, 'warn');
        throw err;
      }

      const now = this.now();
      const accepted = this.closed(rec, RecommendationStatus.ACCEPTED, now);
      accepted.respondedAt = now.toISOString();
      await this.repo.save(accepted); // unconditional: the schedule has been changed, that fact must be recorded
      this.logger.event('recommendation.accepted', { recommendationId: rec.id, activityId: rec.activityId, type: rec.type });

      // other suggestions that were made for the old schedule are obsolete now
      await this.expireStale(actor.tenantId, actor.userId, rec.activityId, activity.schedule, rec.id);

      await this.publish(DetailTypes.RecommendationAccepted, actor.tenantId, actor.userId, {
        recommendationId: rec.id,
        activityId: rec.activityId,
        type: rec.type,
        previous: rec.current,
        suggested: rec.suggested,
      });
      return { recommendation: toDto(accepted), activity };
    });
  }

  dismiss(tenantId: string, userId: string, id: string, reason?: string): Promise<RecommendationDto> {
    return this.locks.run(`rec:${id}`, async () => {
      const rec = await this.require(tenantId, userId, id);
      if (rec.status !== RecommendationStatus.PENDING) {
        throw new ConflictException(`Recommendation is ${rec.status.toLowerCase()} and can no longer be dismissed`);
      }
      const now = this.now();
      const dismissed = this.closed(rec, RecommendationStatus.DISMISSED, now);
      dismissed.respondedAt = now.toISOString();
      if (!(await this.repo.save(dismissed, { ifStatus: RecommendationStatus.PENDING }))) {
        throw new ConflictException('Recommendation changed in the meantime, reload and try again');
      }
      this.logger.event('recommendation.dismissed', { recommendationId: rec.id, activityId: rec.activityId, type: rec.type });
      await this.publish(DetailTypes.RecommendationDismissed, tenantId, userId, {
        recommendationId: rec.id,
        activityId: rec.activityId,
        type: rec.type,
        ...(reason ? { reason } : {}),
      });
      return toDto(dismissed);
    });
  }

  // ---- helpers ---------------------------------------------------------------------------------

  private async require(tenantId: string, userId: string, id: string): Promise<StoredRecommendation> {
    const rec = await this.repo.get(tenantId, userId, id);
    if (!rec) throw new NotFoundException('Recommendation not found');
    return rec;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /** Copy of `rec` in a final state, with the retention TTL. */
  private closed(rec: StoredRecommendation, status: RecommendationStatus, now: Date): StoredRecommendation {
    return {
      ...rec,
      status,
      updatedAt: now.toISOString(),
      ttl: Math.floor(now.getTime() / 1000) + this.options.historyRetentionDays * 86_400,
    };
  }

  /** PENDING -> status, but only if it is still PENDING (never overwrites a concurrent accept / dismiss). */
  private async close(rec: StoredRecommendation, status: RecommendationStatus): Promise<boolean> {
    const done = await this.repo.save(this.closed(rec, status, this.now()), { ifStatus: RecommendationStatus.PENDING });
    if (done) this.logger.event('recommendation.expired', { recommendationId: rec.id, activityId: rec.activityId, type: rec.type });
    return done;
  }

  private async closeAll(recs: StoredRecommendation[], status: RecommendationStatus): Promise<number> {
    let closed = 0;
    for (const rec of recs) if (await this.close(rec, status)) closed++;
    return closed;
  }

  /** Events are informational (audit, dashboards): a bus outage must never fail or roll back the user's action. */
  private async publish(detailType: DetailType, tenantId: string, userId: string, data: object): Promise<void> {
    try {
      await this.publisher.publish([
        newEvent({
          source: EventSources.RECOMMENDATION,
          detailType,
          tenantId,
          userId,
          producer: this.options.producer,
          correlationId: requestContext.get()?.requestId,
          data,
        }),
      ]);
    } catch (err) {
      this.logger.event('event.publish_failed', { detailType, tenantId, userId, error: errorMessage(err) }, 'error');
    }
  }
}

/** The part of a recommendation that the engine controls (used to detect no-op refreshes). */
function contentOf(rec: StoredRecommendation): unknown {
  return {
    activityName: rec.activityName,
    title: rec.title,
    message: rec.message,
    current: rec.current,
    suggested: rec.suggested,
    confidence: rec.confidence,
    currentCompletionRate: rec.currentCompletionRate,
    expectedCompletionRate: rec.expectedCompletionRate,
    evidence: rec.evidence,
  };
}

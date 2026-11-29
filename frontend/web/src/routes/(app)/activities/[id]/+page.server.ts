import { error, redirect } from '@sveltejs/kit';
import { DEMO_TOOLS } from '$app/env/private';
import { addDays, isScheduledOn, minutesToTime, timeToMinutes, todayIn } from '@habitloop/contracts';
import { api, ApiError, soft } from '#lib/server/api.ts';
import { logPayload } from '#lib/server/activity-forms.ts';
import { integers, invalid, requireSession, text, toFailure } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, depends, params }) => {
  depends('app:live');
  const { token } = requireSession(locals);
  const client = api(token);
  let activity;
  try {
    activity = await client.activities.get(params.id);
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) error(404, 'Activity not found');
    throw err;
  }
  const [logs, stats, recommendations] = await Promise.all([
    soft(client.activities.logs(params.id, 90), []),
    soft(client.analytics.activity(params.id), null),
    soft(client.recommendations.list('PENDING'), []),
  ]);
  return { activity, logs, stats, recommendations: recommendations.filter((r) => r.activityId === params.id) };
};

export const actions: Actions = {
  /** Record DONE/MISSED for today or a past day (backfill). */
  log: async ({ request, locals, params }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    try {
      const log = await api(token).activities.log(params.id, logPayload(fd));
      return { action: 'log', status: log.status, localDate: log.localDate };
    } catch (err) {
      return toFailure('log', err);
    }
  },

  updateSchedule: async ({ request, locals, params }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    const frequency = text(fd, 'frequency') === 'WEEKLY' ? 'WEEKLY' : 'DAILY';
    const daysOfWeek = integers(fd, 'daysOfWeek');
    if (frequency === 'WEEKLY' && daysOfWeek.length === 0) return invalid('updateSchedule', 'Pick at least one day.');
    try {
      await api(token).activities.updateSchedule(params.id, { frequency, daysOfWeek: frequency === 'WEEKLY' ? daysOfWeek : undefined, preferredTime: text(fd, 'preferredTime'), reason: 'USER' });
      return { action: 'updateSchedule' };
    } catch (err) {
      return toFailure('updateSchedule', err);
    }
  },

  setStatus: async ({ request, locals, params }) => {
    const { token } = requireSession(locals);
    const status = text(await request.formData(), 'status');
    if (status !== 'ACTIVE' && status !== 'PAUSED') return invalid('setStatus', 'Unknown status.');
    try {
      await api(token).activities.update(params.id, { status });
      return { action: 'setStatus', status };
    } catch (err) {
      return toFailure('setStatus', err);
    }
  },

  /** Mark the whole activity as COMPLETED (goal achieved). */
  complete: async ({ locals, params }) => {
    const { token } = requireSession(locals);
    try {
      await api(token).activities.complete(params.id);
      return { action: 'complete' };
    } catch (err) {
      return toFailure('complete', err);
    }
  },

  archive: async ({ locals, params }) => {
    const { token } = requireSession(locals);
    try {
      await api(token).activities.archive(params.id);
    } catch (err) {
      return toFailure('archive', err);
    }
    redirect(303, '/activities');
  },

  /**
   * Demo helper (DEMO_TOOLS=true): imports 14 days of history in a "late starter" pattern - usually done
   * ~75 min after the scheduled time, missed now and then at the scheduled slot - so analytics and the
   * Recommendation Service have enough data to suggest a better time.
   */
  backfill: async ({ locals, params }) => {
    if (!DEMO_TOOLS) return invalid('backfill', 'Demo tools are disabled.');
    const { token } = requireSession(locals);
    const client = api(token);
    try {
      const activity = await client.activities.get(params.id);
      const today = todayIn(activity.schedule.timezone);
      const preferred = timeToMinutes(activity.schedule.preferredTime);
      const logs: Record<string, unknown>[] = [];
      for (let daysAgo = 14; daysAgo >= 1; daysAgo--) {
        const localDate = addDays(today, -daysAgo);
        if (!isScheduledOn(activity.schedule, localDate)) continue;
        if (daysAgo % 5 === 0) logs.push({ status: 'MISSED', localDate });
        else logs.push({ status: 'DONE', localDate, time: minutesToTime(preferred + 75 + ((daysAgo * 7) % 21) - 10), note: 'Imported (demo)' });
      }
      if (logs.length === 0) return invalid('backfill', 'This activity has no scheduled days in the last two weeks.');
      const { imported } = await client.activities.logBatch(params.id, logs);
      return { action: 'backfill', imported };
    } catch (err) {
      return toFailure('backfill', err);
    }
  },
};

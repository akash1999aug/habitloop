import { api, soft } from '#lib/server/api.ts';
import { invalid, requireSession, text, toFailure } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, depends, url }) => {
  depends('app:live');
  const { token } = requireSession(locals);
  const client = api(token);
  const [today, summary, trends, recent, recommendations, feed] = await Promise.all([
    soft(client.activities.today(), []),
    soft(client.analytics.summary(), null),
    soft(client.analytics.trends(14), []),
    soft(client.activities.recentLogs(8), []),
    soft(client.recommendations.list('PENDING'), []),
    soft(client.challenges.feed(6), []),
  ]);
  return { today, summary, trends, recent, recommendations, feed, welcome: url.searchParams.has('welcome') };
};

export const actions: Actions = {
  /** Mark today's occurrence of an activity DONE or MISSED. */
  log: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    const activityId = text(fd, 'activityId');
    const status = text(fd, 'status');
    if (!activityId || (status !== 'DONE' && status !== 'MISSED')) return invalid('log', 'Invalid log request.');
    try {
      await api(token).activities.log(activityId, { status });
    } catch (err) {
      return toFailure('log', err);
    }
    return { action: 'log', activityId, status };
  },
};

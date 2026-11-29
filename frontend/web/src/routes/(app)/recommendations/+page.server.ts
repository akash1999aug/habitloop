import { describeSchedule } from '@habitloop/contracts';
import { api, soft } from '#lib/server/api.ts';
import { invalid, optionalText, requireSession, text, toFailure } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, depends }) => {
  depends('app:live');
  const { token } = requireSession(locals);
  const client = api(token);
  const [pending, all] = await Promise.all([soft(client.recommendations.list('PENDING'), []), soft(client.recommendations.list('all'), [])]);
  return { pending, history: all.filter((r) => r.status !== 'PENDING').slice(0, 12) };
};

export const actions: Actions = {
  /** Accept: the Recommendation Service applies the suggested schedule through the Activity Service. */
  accept: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const id = text(await request.formData(), 'id');
    if (!id) return invalid('accept', 'Missing recommendation.');
    try {
      const { recommendation, activity } = await api(token).recommendations.accept(id);
      return { action: 'accept', title: recommendation.title, activityName: activity.name, schedule: describeSchedule(activity.schedule) };
    } catch (err) {
      return toFailure('accept', err);
    }
  },

  dismiss: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    const id = text(fd, 'id');
    if (!id) return invalid('dismiss', 'Missing recommendation.');
    try {
      await api(token).recommendations.dismiss(id, optionalText(fd, 'reason'));
      return { action: 'dismiss' };
    } catch (err) {
      return toFailure('dismiss', err);
    }
  },

  refresh: async ({ locals }) => {
    const { token } = requireSession(locals);
    try {
      const fresh = await api(token).recommendations.refresh();
      return { action: 'refresh', count: fresh.length };
    } catch (err) {
      return toFailure('refresh', err);
    }
  },
};

import { api, soft } from '#lib/server/api.ts';
import { activityPayload } from '#lib/server/activity-forms.ts';
import { invalid, requireSession, text, toFailure } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

const VIEWS = { active: 'ACTIVE', paused: 'PAUSED', completed: 'COMPLETED', archived: 'ARCHIVED' } as const;

export const load: PageServerLoad = async ({ locals, depends, url }) => {
  depends('app:live');
  const { token } = requireSession(locals);
  const view = (url.searchParams.get('view') ?? 'active') as keyof typeof VIEWS;
  const status = VIEWS[view] ?? 'ACTIVE';
  const client = api(token);
  const [activities, summary] = await Promise.all([soft(client.activities.list(status), []), soft(client.analytics.summary(), null)]);
  return { activities, stats: summary?.activities ?? [], view: VIEWS[view] ? view : 'active' };
};

export const actions: Actions = {
  /** Form action: create an activity with its schedule rule. */
  create: async ({ request, locals }) => {
    const { user, token } = requireSession(locals);
    const fd = await request.formData();
    const payload = activityPayload(fd, user.timezone);
    const values = { name: payload.name, category: payload.category };
    if (!payload.name) return invalid('create', 'Give the activity a name.', values);
    try {
      const created = await api(token).activities.create(payload);
      return { action: 'create', created: { id: created.id, name: created.name } };
    } catch (err) {
      return toFailure('create', err, values);
    }
  },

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

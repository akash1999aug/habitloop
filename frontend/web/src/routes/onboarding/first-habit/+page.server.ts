import { redirect } from '@sveltejs/kit';
import { api } from '#lib/server/api.ts';
import { integers, invalid, optionalNumber, optionalText, requireSession, text, toFailure } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
  const { user } = requireSession(locals);
  return { user };
};

export const actions: Actions = {
  create: async ({ request, locals }) => {
    const { user, token } = requireSession(locals);
    const fd = await request.formData();
    const values = { name: text(fd, 'name'), category: text(fd, 'category') || 'OTHER' };
    if (!values.name) return invalid('create', 'Give your habit a name.', values);
    const frequency = text(fd, 'frequency') === 'WEEKLY' ? 'WEEKLY' : 'DAILY';
    try {
      await api(token).activities.create({
        name: values.name,
        category: values.category,
        schedule: { frequency, daysOfWeek: frequency === 'WEEKLY' ? integers(fd, 'daysOfWeek') : undefined, preferredTime: text(fd, 'preferredTime') || '07:00', timezone: user.timezone },
        targetValue: optionalNumber(fd, 'targetValue'),
        targetUnit: optionalText(fd, 'targetUnit'),
      });
    } catch (err) {
      return toFailure('create', err, values);
    }
    redirect(303, '/dashboard?welcome=1');
  },
};

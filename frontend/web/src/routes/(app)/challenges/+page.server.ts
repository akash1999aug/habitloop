import { redirect } from '@sveltejs/kit';
import { addDays, todayIn } from '@habitloop/contracts';
import { api, soft } from '#lib/server/api.ts';
import { integers, invalid, optionalNumber, optionalText, requireSession, text, toFailure } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

const TABS = ['discover', 'joined', 'invites', 'feed'] as const;
type Tab = (typeof TABS)[number];

export const load: PageServerLoad = async ({ locals, depends, url }) => {
  depends('app:live');
  const { token, user } = requireSession(locals);
  const client = api(token);
  const requested = url.searchParams.get('tab') as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : 'discover';
  const [challenges, invites, feed] = await Promise.all([
    tab === 'discover' || tab === 'joined' ? soft(client.challenges.list(tab), []) : Promise.resolve([]),
    soft(client.challenges.invites(), []),
    tab === 'feed' ? soft(client.challenges.feed(40), []) : Promise.resolve([]),
  ]);
  const today = todayIn(user.timezone);
  return { tab, challenges, invites, feed, defaults: { startDate: today, endDate: addDays(today, 29) } };
};

export const actions: Actions = {
  /** Form action: create a public or private challenge (the creator joins automatically). */
  create: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    const frequency = text(fd, 'frequency') === 'WEEKLY' ? 'WEEKLY' : 'DAILY';
    const values = { title: text(fd, 'title'), description: text(fd, 'description') };
    if (values.title.length < 3) return invalid('create', 'The title needs at least 3 characters.', values);
    let id: string;
    try {
      const created = await api(token).challenges.create({
        title: values.title,
        description: optionalText(fd, 'description'),
        visibility: text(fd, 'visibility') === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC',
        startDate: text(fd, 'startDate'),
        endDate: text(fd, 'endDate'),
        goalCount: optionalNumber(fd, 'goalCount') ?? 20,
        coverColor: optionalText(fd, 'coverColor'),
        activityTemplate: {
          name: text(fd, 'templateName') || values.title,
          category: text(fd, 'category') || 'OTHER',
          frequency,
          daysOfWeek: frequency === 'WEEKLY' ? integers(fd, 'daysOfWeek') : undefined,
          preferredTime: text(fd, 'preferredTime') || '07:00',
          targetValue: optionalNumber(fd, 'targetValue'),
          targetUnit: optionalText(fd, 'targetUnit'),
        },
        autoJoin: true,
      });
      id = created.id;
    } catch (err) {
      return toFailure('create', err, values);
    }
    redirect(303, `/challenges/${id}?created=1`);
  },

  /** Joining creates the challenge's activity in your own activity list. */
  join: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const id = text(await request.formData(), 'challengeId');
    try {
      const c = await api(token).challenges.join(id);
      return { action: 'join', title: c.title };
    } catch (err) {
      return toFailure('join', err);
    }
  },

  /** Form action: accept a challenge invite (joins the challenge). */
  acceptInvite: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const inviteId = text(await request.formData(), 'inviteId');
    let challengeId: string;
    try {
      challengeId = (await api(token).challenges.acceptInvite(inviteId)).id;
    } catch (err) {
      return toFailure('acceptInvite', err);
    }
    redirect(303, `/challenges/${challengeId}?joined=1`);
  },

  declineInvite: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const inviteId = text(await request.formData(), 'inviteId');
    try {
      await api(token).challenges.declineInvite(inviteId);
      return { action: 'declineInvite' };
    } catch (err) {
      return toFailure('declineInvite', err);
    }
  },
};

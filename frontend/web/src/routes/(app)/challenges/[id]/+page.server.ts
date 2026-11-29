import { error } from '@sveltejs/kit';
import { api, ApiError, soft } from '#lib/server/api.ts';
import { invalid, optionalText, requireSession, toFailure } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, depends, params, url }) => {
  depends('app:live');
  const { token, user } = requireSession(locals);
  const client = api(token);
  let challenge;
  try {
    challenge = await client.challenges.get(params.id);
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) error(404, 'Challenge not found');
    throw err;
  }
  const [leaderboard, feed, members] = await Promise.all([
    soft(client.analytics.leaderboard(params.id), []),
    soft(client.challenges.challengeFeed(params.id, 25), []),
    soft(client.users.members(), []),
  ]);
  const participantIds = new Set(challenge.participants.map((p) => p.userId));
  const invitable = members.filter((m) => m.id !== user.id && !participantIds.has(m.id));
  return { challenge, leaderboard, feed, invitable, banner: url.searchParams.has('created') ? 'created' : url.searchParams.has('joined') ? 'joined' : null };
};

export const actions: Actions = {
  join: async ({ locals, params }) => {
    const { token } = requireSession(locals);
    try {
      await api(token).challenges.join(params.id);
      return { action: 'join' };
    } catch (err) {
      return toFailure('join', err);
    }
  },

  leave: async ({ locals, params }) => {
    const { token } = requireSession(locals);
    try {
      await api(token).challenges.leave(params.id);
      return { action: 'leave' };
    } catch (err) {
      return toFailure('leave', err);
    }
  },

  invite: async ({ request, locals, params }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    const inviteeIds = fd.getAll('inviteeIds').map(String).filter(Boolean);
    if (inviteeIds.length === 0) return invalid('invite', 'Select at least one member to invite.');
    try {
      const sent = await api(token).challenges.invite(params.id, inviteeIds, optionalText(fd, 'message'));
      return { action: 'invite', count: sent.length };
    } catch (err) {
      return toFailure('invite', err);
    }
  },
};

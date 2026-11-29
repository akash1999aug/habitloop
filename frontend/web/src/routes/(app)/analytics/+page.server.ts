import { api, soft } from '#lib/server/api.ts';
import { requireSession } from '#lib/server/forms.ts';
import type { LeaderboardEntryDto } from '@habitloop/contracts';
import type { PageServerLoad } from './$types';

const RANGES = [7, 30, 90] as const;

export const load: PageServerLoad = async ({ locals, depends, url }) => {
  depends('app:live');
  const { token, user } = requireSession(locals);
  const client = api(token);
  const requested = Number(url.searchParams.get('range') ?? 30);
  const range = (RANGES as readonly number[]).includes(requested) ? requested : 30;
  const [summary, trends, cohorts, joined] = await Promise.all([
    soft(client.analytics.summary(), null),
    soft(client.analytics.trends(range), []),
    soft(client.analytics.cohorts(8), []),
    soft(client.challenges.list('joined'), []),
  ]);
  const boards = await Promise.all(
    joined.slice(0, 6).map(async (c) => {
      const board = await soft<LeaderboardEntryDto[]>(client.analytics.leaderboard(c.id), []);
      const me = board.find((e) => e.userId === user.id);
      return { challenge: c, participants: board.length, me: me ?? null, leader: board[0] ?? null };
    }),
  );
  return { summary, trends, cohorts, standings: boards, range, ranges: RANGES };
};

import type { MetricMapping } from '@habitloop/contracts';
import { getProvider } from '@habitloop/contracts';
import { api, soft } from '#lib/server/api.ts';
import { invalid, optionalNumber, requireSession, text, toFailure } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, depends }) => {
  depends('app:live');
  depends('app:integrations');
  const { token } = requireSession(locals);
  const client = api(token);
  const [providers, connections, events, activities] = await Promise.all([
    soft(client.integrations.providers(), []),
    soft(client.integrations.connections(), []),
    soft(client.integrations.events(20), []),
    soft(client.activities.list('ACTIVE'), []),
  ]);
  return { providers, connections, events, activities: activities.map((a) => ({ id: a.id, name: a.name })) };
};

export const actions: Actions = {
  /** Form action: link an external integration (simulated OAuth) with metric -> activity mappings. */
  connect: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    const provider = getProvider(text(fd, 'provider'));
    if (!provider) return invalid('connect', 'Unknown provider.');
    const mappings: MetricMapping[] = [];
    for (const metric of provider.metrics) {
      const activityId = text(fd, `activity_${metric.key}`);
      if (!activityId) continue;
      const threshold = optionalNumber(fd, `threshold_${metric.key}`);
      mappings.push(threshold === undefined ? { metric: metric.key, activityId } : { metric: metric.key, activityId, threshold });
    }
    if (mappings.length === 0) return invalid('connect', 'Map at least one metric to one of your activities.', { provider: provider.id });
    try {
      const c = await api(token).integrations.connect(provider.id, mappings);
      return { action: 'connect', connection: { id: c.id, providerName: c.providerName, webhookPath: c.webhookPath, webhookSecret: c.webhookSecret } };
    } catch (err) {
      return toFailure('connect', err, { provider: provider.id });
    }
  },

  disconnect: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const id = text(await request.formData(), 'connectionId');
    try {
      await api(token).integrations.disconnect(id);
      return { action: 'disconnect' };
    } catch (err) {
      return toFailure('disconnect', err);
    }
  },

  /** Sends a signed device event through the real webhook (wearable simulator). */
  simulate: async ({ request, locals }) => {
    const { token } = requireSession(locals);
    const fd = await request.formData();
    const id = text(fd, 'connectionId');
    const metric = text(fd, 'metric');
    const value = optionalNumber(fd, 'value');
    if (!id || !metric || value === undefined) return invalid('simulate', 'Choose a metric and a value.');
    try {
      const { ack } = await api(token).integrations.simulate(id, metric, value);
      return { action: 'simulate', status: ack.status, duplicate: ack.duplicate, metric, value };
    } catch (err) {
      return toFailure('simulate', err);
    }
  },
};

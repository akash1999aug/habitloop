import { BadRequestException } from '@nestjs/common';
import { getProvider, getProviderMetric, type MetricMapping } from '@habitloop/contracts';

/**
 * Validates metric mappings against the provider catalogue: every metric must exist on the provider
 * and each metric may be mapped only once. Returns normalised copies (no `threshold: undefined`).
 */
export function normalizeMappings(providerId: string, mappings: readonly MetricMapping[]): MetricMapping[] {
  const provider = getProvider(providerId);
  if (!provider) throw new BadRequestException(`Unknown provider '${providerId}'`);

  const seen = new Set<string>();
  return mappings.map((m) => {
    if (!getProviderMetric(providerId, m.metric)) {
      const known = provider.metrics.map((x) => x.key).join(', ');
      throw new BadRequestException(`Provider '${providerId}' has no metric '${m.metric}' (available: ${known})`);
    }
    if (seen.has(m.metric)) throw new BadRequestException(`Metric '${m.metric}' is mapped more than once`);
    seen.add(m.metric);
    return m.threshold === undefined ? { metric: m.metric, activityId: m.activityId } : { metric: m.metric, activityId: m.activityId, threshold: m.threshold };
  });
}

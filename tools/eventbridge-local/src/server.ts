import { EventBus } from './bus.js';
import { loadConfig } from './config.js';
import { Deliverer, HttpLambdaInvoker, SqsQueueSender } from './delivery.js';
import { createHttpServer } from './http.js';
import { createLogger } from './log.js';
import { loadRuleSet, localRules } from './rules.js';

const SHUTDOWN_GRACE_MS = 10_000;

async function main(): Promise<void> {
  const logger = createLogger();
  const config = loadConfig();
  const ruleSet = loadRuleSet(config.rulesFile);
  const rules = localRules(ruleSet.rules);
  const awsOnly = ruleSet.rules.filter((rule) => rule.awsOnly).map((rule) => rule.name);
  if (awsOnly.length > 0) logger.info('skipping AWS-only rules (no local equivalent)', { rules: awsOnly });

  for (const functionName of new Set(rules.flatMap((rule) => rule.targets).flatMap((t) => (t.type === 'lambda' ? [t.function] : [])))) {
    const { url, urlVariable } = config.lambdaEndpoint(functionName);
    if (!url) logger.warn(`no endpoint for Lambda '${functionName}' - deliveries will fail`, { set: urlVariable });
  }

  const busName = config.busName ?? ruleSet.busName;
  const deliverer = new Deliverer({
    config,
    queues: new SqsQueueSender(config.sqsEndpoint, config.accountId, config.region),
    lambdas: new HttpLambdaInvoker(),
  });
  const bus = new EventBus({ busName, accountId: config.accountId, region: config.region }, rules, deliverer, logger);
  const server = createHttpServer(bus, { rules: rules.length, awsOnlyRules: awsOnly.length });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, resolve);
  });
  logger.info('eventbridge-local listening', {
    port: config.port,
    bus: busName,
    rules: rules.map((rule) => rule.name),
    sqsEndpoint: config.sqsEndpoint,
  });

  const shutdown = (signal: string): void => {
    logger.info('shutting down', { signal });
    server.close();
    const forced = setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS);
    void bus.idle().then(() => {
      clearTimeout(forced);
      process.exit(0);
    });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  process.stderr.write(`${JSON.stringify({ level: 'error', service: 'eventbridge-local', msg: 'startup failed', error: err instanceof Error ? err.message : String(err) })}\n`);
  process.exit(1);
});

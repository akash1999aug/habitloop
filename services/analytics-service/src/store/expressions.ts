/**
 * Small builder for DynamoDB `UpdateExpression`s. Every attribute name goes through an expression
 * attribute name placeholder so reserved words (`status`, `timezone`, `name`, ...) never break a statement.
 * `undefined` values are skipped, which makes optional attributes easy to express.
 */
export interface UpdateSpec {
  /** `SET #n = :v` */
  set?: Record<string, unknown>;
  /** `SET #n = if_not_exists(#n, :v)` */
  setIfAbsent?: Record<string, unknown>;
  /** `ADD #n :v` (atomic counters) */
  add?: Record<string, number>;
  /** `REMOVE #n` */
  remove?: string[];
}

export interface BuiltUpdate {
  UpdateExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues?: Record<string, unknown>;
}

export function buildUpdate(spec: UpdateSpec): BuiltUpdate {
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  let n = 0;
  const nameOf = (attr: string): string => {
    const existing = Object.entries(names).find(([, v]) => v === attr);
    if (existing) return existing[0];
    const placeholder = `#n${n++}`;
    names[placeholder] = attr;
    return placeholder;
  };
  const valueOf = (value: unknown): string => {
    const placeholder = `:v${Object.keys(values).length}`;
    values[placeholder] = value;
    return placeholder;
  };

  const sets: string[] = [];
  for (const [attr, value] of Object.entries(spec.set ?? {})) {
    if (value !== undefined) sets.push(`${nameOf(attr)} = ${valueOf(value)}`);
  }
  for (const [attr, value] of Object.entries(spec.setIfAbsent ?? {})) {
    if (value !== undefined) sets.push(`${nameOf(attr)} = if_not_exists(${nameOf(attr)}, ${valueOf(value)})`);
  }
  const adds: string[] = [];
  for (const [attr, value] of Object.entries(spec.add ?? {})) adds.push(`${nameOf(attr)} ${valueOf(value)}`);
  const removes = (spec.remove ?? []).map((attr) => nameOf(attr));

  const clauses: string[] = [];
  if (sets.length) clauses.push(`SET ${sets.join(', ')}`);
  if (adds.length) clauses.push(`ADD ${adds.join(', ')}`);
  if (removes.length) clauses.push(`REMOVE ${removes.join(', ')}`);
  if (clauses.length === 0) throw new Error('UpdateSpec has nothing to update');

  return {
    UpdateExpression: clauses.join(' '),
    ExpressionAttributeNames: names,
    ...(Object.keys(values).length ? { ExpressionAttributeValues: values } : {}),
  };
}

/** True for the error DynamoDB raises when a `ConditionExpression` evaluates to false. */
export function isConditionalCheckFailed(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: string }).name === 'ConditionalCheckFailedException';
}

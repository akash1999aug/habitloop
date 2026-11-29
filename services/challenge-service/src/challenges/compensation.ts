/**
 * Orchestrates "do a remote side effect, then commit locally, undo the side effect if the commit fails".
 *
 * Joining a challenge first creates the participant's activity in the Activity Service (a remote, non-transactional call) and then
 * records the participation in this service's database. If the local transaction fails the freshly created activity would be orphaned,
 * so it is archived again (compensating action). The original error is always the one that propagates.
 */
export interface CompensatedStep<Created, Result> {
  /** The remote side effect. Failing here needs no compensation. */
  create: () => Promise<Created>;
  /** The local transactional commit, given the result of `create`. */
  commit: (created: Created) => Promise<Result>;
  /** Undoes `create`; called only when `commit` threw. */
  compensate: (created: Created) => Promise<void>;
  /** Called when the compensation itself failed (the original commit error is still rethrown). */
  onCompensationFailed?: (created: Created, error: unknown) => void;
}

export async function withCompensation<Created, Result>(step: CompensatedStep<Created, Result>): Promise<Result> {
  const created = await step.create();
  try {
    return await step.commit(created);
  } catch (commitError) {
    try {
      await step.compensate(created);
    } catch (compensationError) {
      step.onCompensationFailed?.(created, compensationError);
    }
    throw commitError;
  }
}

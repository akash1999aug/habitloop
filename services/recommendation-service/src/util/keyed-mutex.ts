/**
 * Serializes async work per key inside one process. Used so that two events (or an event and an API call) for
 * the same activity / recommendation are applied one after the other instead of interleaving their
 * read-modify-write cycles. Across several ECS tasks the DynamoDB conditional writes (`ifStatus`) and the
 * duplicate collapsing in `generateFor` keep the data consistent.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.tails.set(key, tail);
    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}

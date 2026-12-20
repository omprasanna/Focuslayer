export function createSerialQueue() {
  let chain: Promise<unknown> = Promise.resolve();
  return function exclusive<A extends unknown[], R>(
    fn: (...args: A) => Promise<R>,
  ) {
    return (...args: A): Promise<R> => {
      const run = chain.then(() => fn(...args));
      chain = run.catch(() => undefined);
      return run;
    };
  };
}

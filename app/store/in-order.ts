// Runs tasks one after another, in the order they were asked for.

export type InOrder = <Result>(task: () => Promise<Result>) => Promise<Result>;

export function createInOrder(): InOrder {
  let last: Promise<unknown> = Promise.resolve();
  return (task) => {
    const mine = last.then(task);
    last = mine.catch(() => null); // Whoever asked gets the error. The next one still runs.
    return mine;
  };
}

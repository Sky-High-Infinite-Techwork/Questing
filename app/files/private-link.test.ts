import { checkedLink, transfer } from "./private-link";

const real = "https://api.questing.test";
const here = "http://localhost:4310";

test.each([
  ["https://api.questing.test/a", real, true],
  ["https://api.questing.test:443/a", real, true],
  ["https://api.questing.test:444/a", real, false],
  ["https://store.test/a", real, false],
  ["https://questing.test/a", real, false],
  ["https://api.questing.test.evil.test/a", real, false],
  ["https://api.questing.test@evil.test/a", real, false],
  ["http://api.questing.test/a", real, false],
  ["http://localhost:4310/a", real, false],
  ["http://localhost:4310/a", here, true],
  ["http://localhost:4311/a", here, false],
  ["https://localhost:4310/a", here, false],
  ["https://store.test/a", here, false],
  ["http://api.questing.test/a", "http://api.questing.test", false],
  ["http://store.test/a", here, false],
  ["http://localhost.evil.test/a", here, false],
  ["file:///a", here, false],
])("a link to %s, from an app that uses %s: %s", (link, serverUrl, may) => {
  expect(checkedLink(link, serverUrl)).toBe(may ? new URL(link).href : null);
});

test("a link written in an odd way leads only where it was checked", () => {
  const odd = "http://localhost\\@evil.test/a";
  expect(checkedLink(odd, "http://localhost")).toBe("http://localhost/@evil.test/a");
  expect(checkedLink(odd, real)).toBeNull();
});

test("a slow transfer goes on while anything moves, and stops a minute after nothing does", async () => {
  jest.useFakeTimers();
  let move = () => {};
  let isOver = false;
  const sent = transfer(
    ({ signal, onProgress }) =>
      new Promise<string>((_, reject) => {
        move = onProgress;
        signal.addEventListener("abort", () => {
          reject(new Error("Aborted"));
        });
      }),
    new AbortController().signal,
  ).then((result) => {
    isOver = true;
    return result;
  });
  for (let part = 0; part < 5; part += 1) {
    await jest.advanceTimersByTimeAsync(50_000);
    move();
  }
  await jest.advanceTimersByTimeAsync(59_000);
  expect(isOver).toBe(false);
  await jest.advanceTimersByTimeAsync(1000);
  expect(await sent).toBeNull();
  jest.useRealTimers();
});

test("a transfer that was called off never starts", async () => {
  const start = jest.fn();
  const stopping = new AbortController();
  stopping.abort();
  expect(await transfer(start, stopping.signal)).toBeNull();
  expect(start).not.toHaveBeenCalled();
});

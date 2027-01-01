// The place each app test file runs in: jest-expo's own, plus one check at the end of the file.
// A timer left running holds Jest's worker open, or goes off while another file is being tested.
const { createHook } = require("node:async_hooks");
const { performance } = require("node:perf_hooks");
const { setImmediate: nextTurn, setTimeout: delay } = require("node:timers/promises");

const Environment = require(require("jest-expo/jest-preset").testEnvironment);

const PAUSE_MS = 20;
const LONGEST_WAIT_MS = 1000;
// A chain of immediates past either limit is a test failure, not a reason to wait forever. Turns are
// the main limit, because a busy machine counts the same number. The time is only for slow callbacks.
// Sharing one processor with six busy programs, 10,000 quick turns took under 1 second.
const MAX_CHAIN_TURNS = 10000;
const LONGEST_CHAIN_MS = 2000;
// An interval can start short chains faster than they end. This is where we stop waiting for them.
const LONGEST_FINISH_MS = LONGEST_WAIT_MS + LONGEST_CHAIN_MS;

/** The lines of our own code that led here, or every line when none is ours. */
function placeOf({ started }) {
  const lines = started.stack.split("\n").slice(1);
  const ours = lines.filter(
    (line) => !/node_modules|node:|jest-environment|<anonymous>/.test(line),
  );
  return (ours.length ? ours : lines).join("\n");
}

/** Each place once: a loop can leave thousands. */
const placesOf = (entries) => [...new Set(entries.map(placeOf))].join("\n\n");

module.exports = class extends Environment {
  timers = new Map();
  immediates = new Map();
  isOurs = false;
  // The immediate that ran last. What it starts is the next turn of its chain.
  running = null;
  // When the last test ended.
  endedAt = null;
  // The first immediate past a limit.
  overrun = null;
  // Jest's own --detectOpenHandles watches the same way, but it doesn't see these timers.
  watch = createHook({
    init: (id, type, _trigger, handle) => {
      if (this.isOurs) return;
      if (type === "Immediate") this.follow(id, handle);
      if (type === "Timeout") this.timers.set(id, { handle, started: new Error("started") });
    },
    // A promise or a file read in between doesn't end a chain. A timer does, and is waited for itself.
    before: (id) => {
      if (this.immediates.has(id)) this.running = this.immediates.get(id);
      else if (this.timers.has(id)) this.running = null;
    },
    // Called after the callback ran, and also when it was cancelled.
    destroy: (id) => {
      this.timers.delete(id);
      this.immediates.delete(id);
    },
  });

  async setup() {
    await super.setup();
    this.watch.enable();
  }

  // Ignore only our own scheduling call. Its callbacks and other work still count.
  wait(schedule) {
    this.isOurs = true;
    try {
      return schedule();
    } finally {
      this.isOurs = false;
    }
  }

  // Each immediate carries its own place in its chain. Counting our own waits instead would miss the
  // turns that a quiet machine fits into a pause.
  follow(id, handle) {
    const now = performance.now();
    const { turn, since } = this.running ?? { turn: 0, since: now };
    const entry = { handle, started: new Error("started"), turn: turn + 1, since };
    this.immediates.set(id, entry);
    // While tests run, a long chain is their own business.
    if (this.endedAt === null) return;
    const isTooSlow = now - Math.max(since, this.endedAt) >= LONGEST_CHAIN_MS;
    if (entry.turn > MAX_CHAIN_TURNS || isTooSlow) this.overrun ??= entry;
  }

  /** Lets waiting immediates run, and the ones they start, until they end or pass a limit. */
  async drain() {
    while (this.immediates.size && !this.overrun) {
      await this.wait(nextTurn);
      if (performance.now() - this.endedAt < LONGEST_FINISH_MS) continue;
      this.overrun ??= this.immediates.values().next().value ?? null;
      return;
    }
  }

  // Not followed: work that waits on something other than a timer or an immediate, like a chain of
  // file reads. On a busy machine a timer that starts after such a chain can still be missed.
  async handleTestEvent({ name }, state) {
    // The next test's work is not part of the last one's chain.
    this.running = null;
    if (name !== "run_finish") return;
    // A timer that was let go with unref() holds nothing open.
    const left = () => [...this.timers.values()].filter(({ handle }) => handle.hasRef());
    this.endedAt = performance.now();
    for (let waited = 0; !this.overrun && waited < LONGEST_WAIT_MS; waited += PAUSE_MS) {
      // Give 16 ms animations time to end and unreferenced timers time to start work.
      await this.wait(() => delay(PAUSE_MS));
      // After the pause, because a busy machine can spend all of it before that work gets its turn.
      await this.drain();
      if (!left().length) break;
    }
    if (this.overrun) {
      // Stop the chain here so it cannot leak into the next file.
      for (const { handle } of this.immediates.values()) clearImmediate(handle);
      state.unhandledErrors.push(
        new Error(
          `This test file is still scheduling immediates. End the chain. Started here:\n${placeOf(this.overrun)}`,
        ),
      );
    }
    if (!left().length) return;
    // Added to what Jest has, not thrown, so a test that failed is still shown.
    state.unhandledErrors.push(
      new Error(
        "This test file, or one run just before it, left a timer running. End what it started: answer each held request, " +
          `close each outbox, clear each interval. Started here:\n${placesOf(left())}`,
      ),
    );
  }

  async teardown() {
    this.watch.disable();
    await super.teardown();
  }
};

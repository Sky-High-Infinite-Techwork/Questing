// The place each app test file runs in: jest-expo's own, plus one check at the end of the file.
// A timer left running holds Jest's worker open, or goes off while another file is being tested.
const { createHook } = require("node:async_hooks");
const { performance } = require("node:perf_hooks");
const { setImmediate: nextTurn, setTimeout: delay } = require("node:timers/promises");

const Environment = require(require("jest-expo/jest-preset").testEnvironment);

const PAUSE_MS = 20;
const LONGEST_WAIT_MS = 1000;
// A self-rescheduling callback is a test failure, not a reason to wait forever.
const MAX_DRAIN_TURNS = 1024;

/** The lines of our own code that led to a timer, or every line when none is ours. */
function placeOf(started) {
  const lines = started.stack.split("\n").slice(1);
  const ours = lines.filter(
    (line) => !/node_modules|node:|jest-environment|<anonymous>/.test(line),
  );
  return (ours.length ? ours : lines).join("\n");
}

module.exports = class extends Environment {
  timers = new Map();
  immediates = new Map();
  isOurs = false;
  // Jest's own --detectOpenHandles watches the same way, but it doesn't see these timers.
  watch = createHook({
    init: (id, type, _trigger, timer) => {
      if (this.isOurs) return;
      if (type === "Immediate") this.immediates.set(id, timer);
      if (type === "Timeout") this.timers.set(id, { timer, started: new Error("started") });
    },
    // Running callbacks finish before we can sample again. Their children get new IDs.
    before: (id) => {
      this.immediates.delete(id);
    },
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

  async handleTestEvent({ name }, state) {
    if (name !== "run_finish") return;
    // A timer that was let go with unref() holds nothing open.
    const left = () => [...this.timers.values()].filter(({ timer }) => timer.hasRef());
    let turns = 0;
    let waited = 0;
    do {
      // Give 16 ms animations time to end and unreferenced timers time to start work.
      await this.wait(() => delay(PAUSE_MS));
      waited += PAUSE_MS;
      // A busy worker can spend that whole pause before a queued chain runs.
      // Cancelled callbacks leave the map through the destroy hook.
      // Charge slow callbacks to the existing wait budget, too.
      while (this.immediates.size && turns < MAX_DRAIN_TURNS && waited < LONGEST_WAIT_MS) {
        const start = performance.now();
        await this.wait(nextTurn);
        waited += performance.now() - start;
        turns++;
      }
      if (this.immediates.size) {
        // Stop the runaway chain here so it cannot leak into the next file.
        for (const handle of this.immediates.values()) clearImmediate(handle);
        state.unhandledErrors.push(new Error("This test file is still scheduling immediates."));
        break;
      }
    } while (left().length && waited < LONGEST_WAIT_MS);
    if (!left().length) return;
    // Each place once: a loop can leave thousands of timers.
    const places = new Set(left().map(({ started }) => placeOf(started)));
    // Added to what Jest has, not thrown, so a test that failed is still shown.
    state.unhandledErrors.push(
      new Error(
        "This test file, or one run just before it, left a timer running. End what it started: answer each held request, " +
          `close each outbox, clear each interval. Started here:\n${[...places].join("\n\n")}`,
      ),
    );
  }

  async teardown() {
    this.watch.disable();
    await super.teardown();
  }
};

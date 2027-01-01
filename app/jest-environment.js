// The place each app test file runs in: jest-expo's own, plus one check at the end of the file.
// A timer left running holds Jest's worker open, or goes off while another file is being tested.
const { createHook } = require("node:async_hooks");
const { setImmediate: nextTurn } = require("node:timers/promises");

const Environment = require(require("jest-expo/jest-preset").testEnvironment);

const PAUSE_MS = 20;
const LONGEST_WAIT_MS = 1000;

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
  isOurs = false;
  // Jest's own --detectOpenHandles watches the same way, but it doesn't see these timers.
  watch = createHook({
    init: (id, type, _trigger, timer) => {
      if (type === "Timeout" && !this.isOurs)
        this.timers.set(id, { timer, started: new Error("started") });
    },
    destroy: (id) => {
      this.timers.delete(id);
    },
  });

  async setup() {
    await super.setup();
    this.watch.enable();
  }

  /** Waits a moment. The test's timers can end or start others meanwhile, and those still count. */
  pause() {
    return new Promise((resolve) => {
      this.isOurs = true;
      setTimeout(resolve, PAUSE_MS);
      this.isOurs = false;
    });
  }

  async handleTestEvent({ name }, state) {
    if (name !== "run_finish") return;
    // A timer that was let go with unref() holds nothing open.
    const left = () => [...this.timers.values()].filter(({ timer }) => timer.hasRef());
    // React Native's own test animations leave timers of 16 ms, so short ones get time to end.
    // A busy worker can spend that whole pause before a queued chain starts its timer.
    // Give the three immediate turns in the late case time to run alongside the pause.
    const firstPause = this.pause();
    for (let turn = 0; turn < 3; turn++) await nextTurn();
    await firstPause;
    let waited = PAUSE_MS;
    while (left().length && waited < LONGEST_WAIT_MS) {
      await this.pause();
      waited += PAUSE_MS;
    }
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

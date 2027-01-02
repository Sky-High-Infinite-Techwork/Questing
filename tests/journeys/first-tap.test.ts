import assert from "node:assert/strict";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";

import { parseAllDocuments } from "yaml";

const folder = join(import.meta.dirname, "../../.maestro");

/** Plain words that are never a button, so a tap on them changes nothing on any screen. */
const plainWords = [
  "Step . of .",
  "Step . of 3, .*",
  "Find paid jobs and help requests near you.*",
  "Your quest is live",
  "Waiting to send.",
  "Your post",
  "Your quests",
  "Verify your ID",
  "That didn.t send.",
  "Where is the job\\?",
];

type Settings = Record<string, unknown>;

/** Whether the next tap is the first since the app came to the front, and if Home is known to be the open tab. */
type State = { isNextTapFirst: boolean; isHomeOpen: boolean };

/** Makes a state also cover another one that the phone could be in instead. */
function widen(state: State, other: State) {
  state.isNextTapFirst ||= other.isNextTapFirst;
  state.isHomeOpen &&= other.isHomeOpen;
}

const settingsOf = (value: unknown) =>
  (value !== null && typeof value === "object" ? value : {}) as Settings;

/** The commands in a file, with the ones its settings run before and after them. */
function commandsIn(path: string): unknown[] {
  const documents = parseAllDocuments(readFileSync(path, "utf8")).map((document) => {
    if (document.errors[0]) throw document.errors[0];
    return document.toJS() as unknown;
  });
  const commands = documents.at(-1);
  assert.ok(Array.isArray(commands), `${path} has no list of commands`);
  const { onFlowStart = [], onFlowComplete = [] } = settingsOf(documents[0]);
  return [onFlowStart, commands, onFlowComplete].flat();
}

/**
 * Goes through the commands in the order the phone runs them, and lists each first tap that could change something.
 * A retry can start over after any command inside it, so each state in `retries` is widened to cover them all.
 */
function riskyFirstTaps(
  commands: unknown[],
  from: string,
  state: State,
  retries: State[] = [],
): string[] {
  return commands.flatMap((command) => {
    const [name, value] =
      typeof command === "string"
        ? [command, null]
        : (Object.entries(settingsOf(command))[0] ?? []);
    if (name === undefined) return [];
    const settings = settingsOf(value);
    const before = { ...state };
    const risky: string[] = [];

    if (name === "launchApp") {
      state.isNextTapFirst = true;
      state.isHomeOpen = false;
    } else if (["runFlow", "retry", "repeat"].includes(name)) {
      const run = (retries: State[]) => {
        const file = typeof value === "string" ? value : settings.file;
        if (typeof file === "string") {
          const path = join(dirname(from), file);
          risky.push(...riskyFirstTaps(commandsIn(path), path, state, retries));
        }
        if (Array.isArray(settings.commands)) {
          risky.push(...riskyFirstTaps(settings.commands, from, state, retries));
        }
      };
      const atAnyStep = { ...state };
      run([...retries, atAnyStep]);

      // The second time starts from what the first one left. A third would start the same way, so two are enough.
      if (name === "repeat" && Number(settings.times) !== 1) run(retries);
      if (name === "retry" && Number(settings.maxRetries) !== 0) {
        Object.assign(state, atAnyStep);
        run(retries);
      }
    } else if (name === "assertVisible" || name === "extendedWaitUntil") {
      const seen = settingsOf(name === "assertVisible" ? value : settings.visible);
      if (seen.text === "Home" && seen.selected === true) state.isHomeOpen = true;
    } else if (/(tap|press)On/i.test(name)) {
      const isOnlyText = Object.keys(settings).every((key) => ["text", "optional"].includes(key));
      const text = typeof value === "string" ? value : isOnlyText ? settings.text : undefined;
      const changesNothing =
        name === "tapOn" &&
        ((text === "Home" && state.isHomeOpen) || plainWords.some((words) => words === text));
      if (state.isNextTapFirst && !changesNothing) risky.push(`${name}: ${JSON.stringify(value)}`);
      state.isNextTapFirst = false;
    } else if (!/^(assert|wait|takeScreenshot)/.test(name)) {
      state.isHomeOpen = false; // A link, a swipe or going back can leave Home.
    }

    // The phone may skip this one, so what was true before it can still be true after it.
    if (settings.when || settings.while || settings.optional) widen(state, before);
    for (const retry of retries) widen(retry, state);
    return [...new Set(risky)];
  });
}

const check = (path: string) =>
  riskyFirstTaps(commandsIn(path), path, { isNextTapFirst: false, isHomeOpen: false });

// The iPhone can cancel that tap, so a real one can be lost and look like a fault in the app.
const files = globSync("**/*.{yaml,yml}", { cwd: folder });
test("there are files of taps to check", () => {
  assert.ok(files.length > 0);
});
for (const file of files) {
  await test(`${file} starts with a tap that changes nothing, if it taps`, () => {
    const risky = check(join(folder, file));
    assert.deepEqual(risky, [], `Its first tap may change something: ${risky.join(", ")}`);
  });
}

await describe("the check itself, on made-up files", async () => {
  const madeUp = mkdtempSync(join(tmpdir(), "first-tap-"));
  after(() => {
    rmSync(madeUp, { recursive: true });
  });
  const save = (name: string, commands: string, settings = "appId: made.up") => {
    writeFileSync(join(madeUp, name), `${settings}\n---\n${commands}\n`);
    return join(madeUp, name);
  };
  save("pay.yaml", '- tapOn: "Pay"');
  save("pay.yml", '- tapOn: "Pay"');
  save("open.yaml", "- launchApp");
  const homeIsOpen = '- extendedWaitUntil:\n    visible: { text: "Home", selected: true }';
  const harmless = '- tapOn: "Step . of ."';

  const caught: Record<string, string> = {
    "a tap": '- tapOn: "Pay"',
    "a tap with its words on the next line": '- tapOn:\n    text: "Pay"',
    "a tap with its words after another setting": '- tapOn:\n    index: 0\n    text: "Pay"',
    "a tap with no words": "- tapOn:\n    point: 50%,50%",
    "a tap at a spot near harmless words": '- tapOn: { text: "Step . of .", point: "50%,50%" }',
    "a double tap": '- doubleTapOn: "Pay"',
    "a long press": '- longPressOn:\n    text: "Pay"',
    "a long press on harmless words": '- longPressOn: "Step . of ."',
    "a file": "- runFlow: pay.yaml",
    "a file ending in .yml": "- runFlow: pay.yml",
    "a file after its values": "- runFlow:\n    env:\n      TAB: Map\n    file: pay.yaml",
    "a file in brackets": "- runFlow: { file: pay.yaml }",
    "commands inside runFlow": '- runFlow:\n    commands:\n      - tapOn: "Pay"',
    "commands inside retry": '- retry:\n    maxRetries: 2\n    commands:\n      - tapOn: "Pay"',
    "commands inside repeat": '- repeat:\n    times: 2\n    commands:\n      - tapOn: "Pay"',
    "a tap after a file that opens the app": `${harmless}\n- runFlow: open.yaml\n- tapOn: "Pay"`,
    "a tap after the app is opened again": `${harmless}\n- launchApp\n- tapOn: "Pay"`,
    "a tap after one that may be skipped":
      '- tapOn: { text: "Step . of .", optional: true }\n- tapOn: "Pay"',
    "a tap after a file that may be skipped":
      '- runFlow:\n    when: { visible: "Hi" }\n    commands:\n      - tapOn: "Step . of ."\n- tapOn: "Pay"',
    "a tap that starts the next round, after the app is opened again": `${harmless}\n- repeat:\n    times: 2\n    commands:\n      - tapOn: "Pay"\n      - launchApp`,
    "a tap in a loop with no set number of rounds": `${harmless}\n- repeat:\n    while: { visible: "Hi" }\n    commands:\n      - tapOn: "Pay"\n      - launchApp`,
    "a tap that starts the next try, after the app is opened again": `${harmless}\n- retry:\n    commands:\n      - tapOn: "Pay"\n      - launchApp\n      - assertVisible: "Hi"\n      ${harmless}`,
    "a tap that starts the next try, after a file opened the app": `${harmless}\n- retry:\n    commands:\n      - tapOn: "Pay"\n      - runFlow: open.yaml\n      ${harmless}`,
    "Home, when it was open only in the first round": `${homeIsOpen}\n- repeat:\n    times: 2\n    commands:\n      - tapOn: "Home"\n      - launchApp`,
    "Home, after a link may have left it": `${homeIsOpen}\n- openLink: questing://map\n- tapOn: "Home"`,
    "Home, when no one looked if it is open": '- tapOn: "Home"',
    "Home, when it was open before the app was opened again": `${homeIsOpen}\n- launchApp\n- tapOn: "Home"`,
  };
  for (const [name, commands] of Object.entries(caught)) {
    await test(`it catches ${name}`, () => {
      assert.equal(
        check(save("start.yaml", `- launchApp:\n    stopApp: false\n${commands}`)).length,
        1,
      );
    });
  }

  await test("it catches a tap in the commands a file runs first", () => {
    const settings = 'appId: made.up\nonFlowStart:\n  - launchApp\n  - tapOn: "Pay"';
    assert.equal(check(save("start.yaml", harmless, settings)).length, 1);
  });

  const passed: Record<string, string> = {
    "harmless words, then a real tap": `- launchApp\n${harmless}\n- tapOn: "Pay"`,
    "Home when it is open, then a real tap": `- launchApp\n${homeIsOpen}\n- tapOn: "Home"\n- tapOn: "Pay"`,
    "a real tap when the app was not opened": '- tapOn: "Pay"',
    "a real tap before the app is opened, in a loop of one round":
      '- repeat:\n    times: 1\n    commands:\n      - tapOn: "Pay"\n      - launchApp',
    "a real tap before the app is opened, with no tries left":
      '- retry:\n    maxRetries: 0\n    commands:\n      - tapOn: "Pay"\n      - launchApp',
    "harmless words that start each round": `- repeat:\n    times: 3\n    commands:\n      - launchApp\n      ${harmless}\n      - tapOn: "Pay"`,
    "no taps": "- launchApp\n- pressKey: Home",
  };
  for (const [name, commands] of Object.entries(passed)) {
    await test(`it lets through ${name}`, () => {
      assert.deepEqual(check(save("start.yaml", commands)), []);
    });
  }

  await test("a file it can't read fails the check", () => {
    assert.throws(() => check(save("start.yaml", "- tapOn: [")));
    assert.throws(() => check(save("start.yaml", "launchApp: {}")), /has no list of commands/);
    assert.throws(() => check(save("start.yaml", "- runFlow: missing.yaml")), /ENOENT/);
  });
});

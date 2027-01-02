# Journeys

A journey is one thing a person does from start to end, like posting a job and hiring someone. Each is written twice: once against the real server, and once on both simulated phones. You add files in your own section's folder. You never touch the workflow.

## What runs, and when

| | Server journeys | Phone journeys |
| --- | --- | --- |
| Files | `tests/journeys/<section>/<number>-<name>.journey.ts` | `tests/journeys/<section>/<number>-<name>.phone.ts`, with its taps in `.maestro/<section>/` |
| On your machine | `npm run test:full` | Only on GitHub, because it needs the phones |
| On GitHub | In the full checks | `phone-journeys-iphone` and `phone-journeys-android`, on a section's pull request into main, on any other pull request into main that changes the app or the server, and on any change to this run itself |

**A skipped phone check is not a pass.** Whoever merges a section looks for both checks in green on the exact head.

The first iPhone run on a branch builds the whole app. Later runs reuse its native parts, but only when nothing they are made from has changed and that iPhone job passed. The code, pictures and settings are always made fresh from the exact commit, by `refresh-iphone-app.sh`. Each full build also checks that a refreshed app matches it, file for file.

To see which kind a run was, open its `phone-journeys-iphone` job. If "Build the iPhone app" says "Not needed", it reused the parts, and the run's summary names the run and the commit they were built from. If that can't be proven, the run does a full build. A branch that hasn't brought in main's `refresh-iphone-app.sh` always gets a full build. So does a pull request from a fork. To force a full build, delete the run's `phone-app-` artifact, or change `refresh-iphone-app.sh`.

Every journey starts with an empty Postgres 16, the real migrations, the made-up people, the real built server and a clean app. So their order never matters. The runner finds the files by itself, and finding none is a failure.

It uses the Postgres 16 on your machine. On a Mac you must install it: `brew install postgresql@16`. On Linux, a machine without one uses a pinned copy that `npm ci` brings, so there is nothing to install. The run says so when it does. To use your own: `sudo apt install postgresql-16`.

The copy is `@embedded-postgres/linux-x64` or `linux-arm64`, a community package with the PostgreSQL programs. It is only for these tests. When you raise its version, stay on 16 and check its files against [the builds it packs](https://github.com/zonkyio/embedded-postgres-binaries).

## Add a server journey

`tests/journeys/posting/2-post-a-job.journey.ts`:

```ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { serverJourney } from "../server-journey.ts";

await serverJourney("Pat posts a job", async ({ send }) => {
  const tap = { requestId: randomUUID(), happenedAt: new Date().toISOString() };
  const refused = await send("postQuest", {}, { tap });
  assert.equal(refused.ok, false);
});
```

`send(name, input, { token, tap })` sends a real action over HTTP, with the headers the app sends. Give it a session `token` to be signed in. Give it a `tap` when the action changes something, because the server refuses it without one. Send the same `tap` again to try a repeat. `serverUrl` and `databaseUrl` are there for anything else. No real text is ever sent. `newestCode(textsFile, phone)` from `texts.ts` reads the code the server would have texted. When a journey fails, it prints what the server printed.

## Add a phone journey

The steps, in `tests/journeys/posting/2-post-a-job.phone.ts`:

```ts
import type { PhoneJourney } from "../phone-journey.ts";

export const journey: PhoneJourney = async (phone) => {
  phone.openApp();
  await phone.taps("posting/write-a-job.yaml");
  phone.relay.loseNextReply();
  await phone.taps("posting/send-it.yaml");
  await phone.pictures("sent");
};
```

The taps, in `.maestro/posting/send-it.yaml`:

```yaml
appId: ${APP_ID}
---
- launchApp:
    stopApp: false
- tapOn: "Post the job"
- assertVisible: "Posted"
```

| Step | What it does |
| --- | --- |
| `openApp()`, `closeApp()` | Opens the app like a tap on its icon. Closes it fully |
| `installFresh()` | Puts the app on again with nothing saved, like on a new phone |
| `await taps(file, values)` | Runs one file of [Maestro](https://docs.maestro.dev) taps on the open app. The file reads each value by its name, like `${CODE}`. The server keeps answering the app while they run. Every file uses the same Maestro, so only the first one waits for it to start |
| `await cutSignal()`, `await bringSignalBack()` | Nothing reaches the server until it is back |
| `relay.hangStoreReport()` | Call it after `cutSignal()`. Like a signal too weak to use: the app's own storage report is taken and never answered, also once the signal is back, and everything else is dropped. The app must open without waiting for it |
| `relay.loseNextReply()` | The server does the work, but the phone never hears back |
| `relay.loseReplies(which)` | The same, for every send until you turn it off. Use this one when it must be a certain send, because the phone may ask again by itself. For a send from the outbox, name its path, such as `"/actions/postQuest"`, because the outbox sends nothing until the server answers its first question. To turn it off in the middle of a file of taps, see `accounts/lost-answer.yaml` |
| `relay.passTo(url)` | Sends everything from then on to another server, like the test site in `test-site/3-code-from-the-inbox.phone.ts` |
| `await world.serverLater(days)` | Starts one more server on the same database, with its clock that many days ahead, and gives back its address. Use it with `relay.passTo(url)` for what only time going by can show. The phone's own clock stays right, so what the app works out by itself doesn't change |
| `relay.askForStandIn()` | Call it before `openApp()`. The app then shows a test screen with the signed-in person's saved account where Home would be, until a screen of our own shows saved answers |
| `relay.seen` | What the app tried to send so far: the method, the path and the app's commit. No bodies and no sign-in tokens. It doesn't prove the server answered |
| `relay.buildAnswers` | Each good answer the server gave the app about its commit. Use it to prove the app really reached the server |
| `standAt({ latitude, longitude })` | Puts the phone at that spot and lets the app read it without asking. Call it before `openApp()`, and again after `installFresh()` |
| `setReduceMotion(isOn)` | For the next time the app opens. Every journey starts with it on |
| `setLargeText(isOn)` | Makes every word on the phone about a third larger. Call it while the app is closed. Every journey starts with the normal size |
| `await watchForMovement(name)` | Takes three pictures and says if the screen moved between them. It leaves out the phone's own clock and signal at the top |
| `await pictures(name)` | Saves the screen in light and in dark |

- Start each file of taps with `launchApp` and `stopApp: false`, as above. It brings the app back in front of Maestro's own helper without starting it again.
- The iPhone can cancel the first tap after that: the app feels it start, but the button never gets its press (issue 427). So make the first tap one that changes nothing, like the tab that is already open. `first-tap.test.ts` checks this and lists the words it accepts. It takes "Home" only after the file waited for that tab to be `selected`.
- To open a tab, run `open-tab.yaml` with the tab's name in `TAB`, like `smoke/tabs.yaml` does. It taps again until the tab is open, and fails if it never opens.
- `retryTapIfNoChange: true` taps again when the screen stays the same. It misses a lost tap if anything else on the screen changed. Use it only where a second tap is harmless. Never use it on something that sends, because it could hide a button that sends twice.
- The phones have Reduce Motion on, because the taps wait for the screen to stop moving. So a journey only shows that something moves if it turns that off, like `smoke/1-moves.phone.ts`. Then only look at the screen and don't tap: on Android each check of a moving screen takes about 20 seconds, and one tap took over 7 minutes.
- The phone run's app looks addresses up in `app/journey/address-stand-in.ts`, never on the internet. An address that isn't in there is not found. Add one there when a journey needs another answer.
- The phone run's app always shows early January, with snow falling. The real date's look would make the check of the movement depend on the day: in some weeks only the grass sways a little.
- The run keeps one Maestro open for all files of taps (`maestro.ts`), because starting it for each one was more than half of the iPhone's run. A journey that fails closes it, so the next one gets a new one. The iPhone's whole run stops at 95 minutes, and Android's at 65.
- Before the first journey, the iPhone run starts Maestro once on the phone's own Settings and waits up to 5 minutes. That first start keeps the Mac busy for about 4 minutes, and a log in then got no answer in time (issue 614).
- Find things by the words or labels a person or a screen reader gets, not by hidden test names. The one exception is checking what was typed: that looks at the box by its `testID`, because the same words can be elsewhere on the screen.
- The iPhone simulator has no airplane mode, so there the phone still thinks it has a network. The app must decide "no signal" from a send that got no answer.
- A clean app opens on the welcome. To start signed in, open the app and call `await logIn(phone, people.sam)` from `phone-log-in.ts`. It ends on Home, or on the words you give it last.
- Type with a plain `inputText`. Maestro sends the first letter and then the rest at once, like a very fast person, so it also shows that the app keeps every letter. A missing letter is a fault in the app: don't type slower or type it again.
- Type words with `type-name.yaml` and a phone number with `type-phone-number.yaml`, and give each the `testID` of the box as `BOX`. They wait until that box has what was typed. Otherwise a lost letter only fails the run much later, far from the cause. Only the box itself counts, because a name can be elsewhere on the screen, and keyboards offer it above their keys, also when the box is empty. `keyboard-log.test.ts` lets no other file type, except the one for the code.
- When a slow Mac keeps the app busy for about 5 seconds in the middle of a letter, iOS closes the keyboard by itself (issue 573). No number is lost, but the box shows brackets early. The taps tell the run so, by asking `BOX_LEFT`, which every file of taps is given. That passes only when the phone's own log says iOS closed that very box. Each box needs its own proof. If the log doesn't say so, the run fails, because then the app may have closed its own box. A missing log, or one that stops too early, counts as no proof.
- When taps fail on the iPhone, the job log has "what the keyboard did": when each box got and lost focus, how long each letter took, and whether iOS took the keyboard away. It never shows a letter.
- The runs are public. The runner takes every texted code out of the log and the saved files, and drops the pictures Maestro took during taps that were given a code. It can't see a code in a picture you take, so never call `pictures` while a code is on the screen.
- If your section changes the first screen a new phone shows, change `.maestro/smoke/welcome.yaml`.

## Add made-up rows

`tests/journeys/seed/world.ts` has Pat, who posts, Sam, who works, Lee, who must never see Pat's or Sam's things, an admin, one paid job and one help request. A section adds its own rows in `tests/journeys/<section>/seed.ts`:

```ts
import type { Database } from "../seed/world.ts";

export async function seed(db: Database): Promise<void> {
  await db.savedQuest.createMany({ data: [], skipDuplicates: true });
}
```

- Give every row a fixed id, and use `skipDuplicates`. The test site adds the rows again on every deploy, so a second time must change nothing.
- Never change another section's rows.
- Phone numbers are 555-0100 to 555-0199, which are never real.
- `QUESTING_SITE=test npm run seed --workspace tests` adds it all to the database in `DATABASE_URL`. It refuses without `QUESTING_SITE=test`, because one of the people is an admin.

## When a phone check is red

1. Open the run on GitHub. The failed step says what went wrong. "The phone didn't start" and "wasn't listed as ready" can point to GitHub's machine, but that is a guess until step 3 proves it.
2. The pictures, Maestro's answer to each file of taps (`answer.json`), and the server, relay and phone logs are at the bottom of the run's page for 14 days.
   A journey's files get there only once its sign-in codes are hidden in them. So when the run itself breaks in the middle of a journey, that journey has none.
   If the iPhone never got to its first tap, look in the log for "the phone during Maestro's first start". The run watches that start and writes down what the phone's home screen was doing while Maestro waited for it (issue 373, cause not proven yet). Copy that part to the issue.
   If Android's taps fail with "Maestro Android driver did not start up in time", look for "Maestro's helper:" in the log. The helper on the phone says there why it stopped. `maestro.ts` says which port it uses.
3. Find the cause. A rerun can help find the cause, but it never counts as a pass until the cause is proven. If the cause can't be proven, open a job, and hold the affected change until the cause is proven and the required checks pass. See "Fix the cause, not the symptom" in [START-HERE.md](../../START-HERE.md).

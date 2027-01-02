# Questing code quality guide

Every build follows the [company goal](COMPANY-GOAL.md). This guide is how a builder seat gets there.

## Finished result

Each part PR is correct, simple, and easy to read. It matches its plan and the design. The builder has already run every check and fixed everything, so review, QA and security find nothing, and no fix round is needed.

## Who this is for

Every builder seat, on every provider: Grok, Claude Duet and GPT Dot. Reviewers use it too, to judge the same bar.

## The build steps

### 1. Understand before you code

- Read the part issue, the section issue, the handoff note, the plan and the design.
- Read the files your part owns, and the code around them.
- Say the job back in plain words: what it must do, what goes in, what comes out, what can go wrong, and how you will know it works.
- If you cannot say that, you are not ready to write code. Ask on the job issue first.
- Look for code that already does this. Reuse it before you write new code.

### 2. Plan first

- Write a short plan in the PR description or on the part issue before you build. Keep it short.
- The plan lists: the finished result, the files you will add or change, the simplest approach, and the tests you will write.
- Compare at least two ways to do it when there is a real choice. Pick the one with the least new code that fully meets the need.
- Name what you are not building.
- Say how the change fits the existing code: what it plugs into, and what shared code it reuses.

### 3. Design the edges first

- Decide the inputs, outputs, errors and failure messages before the inside code.
- Write the tests or a usage example first where you can. That puts you in the caller's seat.
- List the edge cases now: empty, one item, missing, zero, negative, too large, duplicates, bad input, offline, slow network, and the user doing it twice.

### 4. Build in small, checked steps

- Build one small piece at a time. Run the checks after each piece.
- Keep each change small enough that a failure points at the last thing you changed.
- Make the code clean as you go. "Clean it up later" does not happen.
- Stay inside the files your part owns.

## How to write the code

### Simplest design that works

- Write the least code that fully solves the job.
- Do not build for a future that may never come. No unused options, layers or helpers "just in case".
- Wait for real repeated cases before you make a shared abstraction. A little duplication is cheaper than the wrong abstraction.
- If the same knowledge is copied in two places, give it one home.
- Delete code the change makes dead.

### Easy to read and change

- Write for the next reader. Clear beats clever.
- Names say what a thing is or does, like `daysUntilExpiration`, not `d` or `handle`.
- A name must not lie. A function named `getUser` does not also write to the database.
- Use the same word for the same idea everywhere.
- Keep functions short and doing one thing.
- Use guard clauses and early returns instead of deep nesting.
- Comments explain why, not what. Write one when the reason is not in the code.
- Follow the style already in the codebase, even if you prefer another.

### Structure and boundaries

- Each file or module has one job. Put a one-line comment at the top of each new module saying what it owns.
- Keep the logic that computes separate from the code that touches the network, database or screen.
- Pass dependencies in. Do not reach out to hidden global state.
- No circular imports.
- Screens use the shared types and action contracts in `shared/`. They do not invent their own copies.
- Outside services (payments, texts, push, ID check) are used only through their interface in `server/src/services/`.

### Types

- TypeScript strict mode is always on. Never turn it off for a file.
- No `any`. Use `unknown` and narrow it.
- No `@ts-ignore` or `@ts-expect-error` to silence an error. Fix the type.
- Model the data so bad states cannot be written, for example with union types for job status.
- Check all outside input at the edge with a schema (Zod), and use the type that schema gives you.

### Errors

- Handle the error paths as carefully as the happy path.
- Never swallow an error with an empty catch.
- Show users a clear, kind message. Keep private details out of messages and logs.
- Leave data consistent when something fails halfway. Use a database transaction when one action changes several rows.
- Make actions safe to repeat, like payments and webhooks. A second call must not charge or create twice.

### Security basics

- Never trust input from the app, a link, a webhook or another service. Check it on the server.
- Check who the user is, and whether they may do this action, on every server action.
- Never put a key, password or token in code, tests, logs or comments.
- Never log personal data.
- Use the database library's safe queries. Never build a query by joining strings.
- Money is stored in whole cents, as integers.
- Time is stored in UTC.

### Performance

- Pick the right data shape and algorithm at the start. Do not query the database inside a loop.
- Do not micro-optimize without measuring.
- Keep lists paged, and keep heavy work off the screen thread.

### Interface quality

- Match the design and its wording exactly. If you must add something it doesn't show, write a design note. See "Changes the design doesn't show" in START-HERE.md.
- Build the loading, empty, error and offline states, not just the happy path.
- Use the theme tokens. Do not hard-code colors or sizes.
- Every button and field has a label a screen reader can read, and is big enough to tap.
- Text stays readable in light and dark mode.

## Tests

- Test behavior, not inside steps. A test should still pass after a refactor that keeps the behavior.
- Each test checks one behavior. Name it after that behavior.
- Cover the happy path, the edge cases from step 3, and the failure cases.
- Watch each new test fail before the code makes it pass, or break the code on purpose once to see it fail. A test you never saw fail is not yet trusted.
- Tests do not depend on real time, real randomness or the real network. Control them.
- For every bug found, add a test that fails because of the bug, then fix it. Follow "Fix the cause, not the symptom" in [START-HERE.md](START-HERE.md).
- Never skip, delete or weaken a test to make checks pass.
- Coverage is a way to find gaps, not a target.

### Try them all, don't pick examples

Use this when the same mistake could happen in more than a few ways, such as a save that stops partway or an answer with a bad field. Examples picked by hand miss some of the ways, and each review then finds the next one. When there are only a few ways, normal tests are enough.

First write what must always be true, in one plain line. Then write one test that goes through the ways by itself:

- **Steps that can fail**, like saves, reads, network calls and commands: run the whole path once and count those calls. Then run it once for each call, with only that call going wrong, and check your line each time. Make it go wrong two ways: it does nothing, and it does half its work, like a save that stops partway. Then run the next step on what it left behind. Use stand-ins, never the live service.
- **Answers from outside**, like GitHub, files and settings: start from one good answer that you made up, never real data, and spoil one field at a time. Make it missing, null, empty, the wrong type, negative or a fraction where that can apply, and at odds with another field. Fields that don't matter go on a short list in the test, with the reason.
- **Text, dates and amounts**: compare with an answer you can trust, like the standard library, over the whole range.
- **Lists and copies**: try 0, 1, 2 and 3 of the same thing. Then add, remove, change and move one. Compare each result with an answer you can trust: one worked out by hand, or by a simpler way that doesn't use the code you are testing.

Keep a normal case that must still pass, and see the test fail once, like any new test. If the whole range is too slow for every run, run it once by hand and keep a smaller set in the test. In the PR, give your one line, what the cases covered and how many ran, like "every text of 0 to 3 letters from a list of 7, 400 cases". The number alone doesn't say what was left out.

If your own rule keeps failing the test, don't patch it again. Follow the published standard, or use something already in the repo that gets it right.

This spoils one thing at a time. Two failures together, and data saved by an older version, still need their own tests.

## Self-review before you push

Do this before you open or update a PR. Read your own diff from top to bottom, as if someone else wrote it.

1. Run every check the repo has: format, lint, typecheck, unused code, boundaries, tests and secret scan. All must pass. Put the commands and results in the PR.
2. Compare the diff to the plan and the design. Does it do what they say? Is anything missing? Is anything extra?
3. Look for the common AI mistakes listed below.
4. Check every edge case and error path has code and a test.
5. Read each changed file as the next person who must change it. Is it clear?
6. Remove debug prints, commented-out code, unused imports, leftover files and TODO notes.
7. Check the PR only touches files your part owns.
8. Use the real user path once, and write what happened.

If you can, review again with fresh eyes: start from the plan and the diff only, not from your memory of writing it.

## Common AI mistakes to catch

- Code that looks right but solves a slightly different problem than the plan.
- Made-up functions, options or packages that do not exist. Check the docs.
- Copied code instead of reusing what exists.
- Extra layers, options or helpers nobody asked for.
- The happy path only. Missing empty, error, offline or permission states.
- Swallowed errors, or errors logged and ignored.
- `any`, type casts, or silenced type errors.
- Tests that pass without checking anything, or tests changed to fit the code.
- Missing server-side checks of input and permissions.
- Debug leftovers.
- Claiming "done" or "tests pass" without running them.

## Pre-flight check

When you think the work is done, do this quick check before you call the PR ready. It catches the problems the merge checks and the merge queue would find, while they are still cheap to fix.

1. Rerun the checks. Run the same checks the merge will run, on your own machine, on the exact commit you will push. For a part PR, that is the soft checks. For a section PR into main, that is the medium and full checks. For any other PR into main, that is the soft and full checks. Run all of them, the app's too, also when you changed only a tool. Only a change to nothing but Markdown files skips the heavy ones, as the merge does. If your branch is behind its target branch, bring in the latest target branch first, so you test what the merge will really see.
2. Confirm it is done. Reread your own diff against the part's finished result and its acceptance list. Check every item is really built, and nothing extra was added.
3. Hunt for bugs. Look again at the edge cases, the error paths, and the "Common AI mistakes to catch" list above. If a screen changed, walk it in a browser too, with the steps under "A quick look at a screen change" in the [builder skill](.agents/skills/builder/SKILL.md). A real phone is still checked separately.
4. Fix what you find, then run the pre-flight check again from step 1.
5. Mark the PR ready only when all of it is clean.
6. Record the proof in the PR: the full commit SHA, the commands you ran and their results, each acceptance item marked done, and what the bug hunt found and fixed.

The pre-flight check does not replace any check or review. Those still run after it.

## Definition of done

A part is done only when all of these are true:

- It does what the plan and the design say, and nothing more.
- It follows the company goal and this guide.
- All checks pass on the exact head commit, run by you.
- Tests cover the behavior, the edge cases and the failures.
- Loading, empty, error and offline states are handled where the part has a screen.
- Input and permission checks are on the server where the part has a server action.
- No secrets, debug leftovers or dead code.
- Anything people will see that the design doesn't show has a design note, and the PR body has the `Design note:` line with its link, not `pending`.
- Words people agree to, and the major details of whole new pages or steps, match what Skyy signed off, or show the "Waiting for sign-off" placeholder. See "Skyy signs off on major things first" in START-HERE.md.
- Only files the part owns were changed.
- The PR description has the plan, the check results and the proof of the user path on the full head SHA.
- Your self-review found nothing left to fix.
- The pre-flight check passed on the exact head commit, and its proof is in the PR.
- It passes the test guard in [PRE-BUILD.md](PRE-BUILD.md), section 7.

Before the first real build part, the dry run in [PRE-BUILD.md](PRE-BUILD.md), section 5, must pass.

## One real example of good work

The part: "Posting server: create a job."

Plan, written before code:

```
Finished result: a signed-in poster can post a paid or help job. Bad input is rejected with a clear message.
Files: server/src/posting/create-job.ts, server/src/posting/create-job.test.ts
Simplest approach: one function that checks the input with the shared schema, then saves the job.
Not building: drafts, editing, or payments.
Tests: good paid job, good help job, empty title, pay below zero, pay with cents as a fraction, not signed in, same request sent twice.
```

The shared input schema, in shared/:

```ts
export const newJobInput = z.object({
  kind: z.enum(["paid", "help"]),
  title: z.string().trim().min(1).max(80),
  payCents: z.number().int().min(0),
});
```

The code checks the user and the input first, then saves:

```ts
// Creates a job for the signed-in poster. Owns input checks for new jobs.
export async function createJob(poster: SignedInUser | null, raw: unknown, key: string) {
  if (!poster) return fail("not_signed_in", "Please sign in to post a job.");
  const parsed = newJobInput.safeParse(raw);
  if (!parsed.success) return fail("bad_input", "Please check the job details.");
  const job = parsed.data;
  if (job.kind === "paid" && job.payCents === 0) {
    return fail("bad_input", "A paid job needs pay above zero.");
  }
  return saveJobOnce(poster.id, job, key); // the key stops a double tap from posting twice
}
```

One test:

```ts
test("rejects a paid job with zero pay", async () => {
  const result = await createJob(signedInPoster, { kind: "paid", title: "Mow lawn", payCents: 0 }, "k1");
  expect(result).toEqual({ ok: false, code: "bad_input", message: "A paid job needs pay above zero." });
});
```

Why this is good: it is short, the names are clear, the input and the user are checked on the server, money is whole cents, a double tap cannot post twice, and each test names one behavior. The PR lists the plan, the passing checks and the proof.

## Tools to add in Foundation (plan only)

There is no app code yet. Foundation part F1 sets up lint and typecheck, and F5 sets up tests. These tools are recommended for that work. Nothing here is installed yet.

Checks for part PRs (soft checks, keep them fast, a few minutes at most):

- TypeScript strict mode. Turn on `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` in every tsconfig. This catches missing values and wrong types before any test runs.
- ESLint with `eslint-config-expo`, plus typescript-eslint type-checked rules. Set `npx expo lint`. Treat warnings as failures. Add rules that ban `any`, `@ts-ignore`, floating promises and empty catch blocks.
- Prettier is the formatter. Decided by Skyy, Dec 22, 2026. Expo documents it. Run it in check mode. This ends style debates.
- Knip. Finds unused files, exports and dependencies, so dead code does not pile up.
- dependency-cruiser. Enforces the folder boundaries: app screens do not import server code, sections do not import each other's insides, no circular imports, and outside services are used only through `server/src/services/`.
- Secret scan. GitHub push protection is already on. Add a local secret scan before push as a second guard.
- Unit tests: Jest with `jest-expo` and React Native Testing Library for the app, as Expo documents. Vitest is fine for server logic if Foundation prefers it. Pick one runner per project and keep it.
- Zod schemas in `shared/` for every action input, shared by the app and the server.

Checks for section PRs into main (medium and full checks):

- All soft checks again, on the combined result.
- Integration tests against a real test database for server actions that touch the database.
- End-to-end tests: Playwright for the Next.js server routes and web pages, and Maestro for the phone app flows. Keep a few, for the main user journeys only.
- CodeQL code scanning. Free for public repos. Finds security bugs like injection and unsafe input use.
- `npm audit` or GitHub Dependabot alerts for known bad dependencies.
- fast-check property tests for logic with clear rules, like fees, pay and dates.
- Stryker mutation testing, now and then, not on every PR. It shows whether the tests really check behavior. It is slow, so run it on a schedule.

Later, as a ratchet:

- Keep one baseline file with lint warnings, `any` counts and check times. A PR may not make a number worse. A better number is written into the baseline in the same PR. Loosening it needs Skyy's written okay.

Hooks:

- A pre-push hook can run the fast checks, so problems are caught before they reach GitHub. It is a helper. The CI checks stay the real gate.

## Lessons loop

When a check or review does find something, we learn from it once, so it does not happen again. Each lesson is its own small file in `metrics/lessons/`. [LESSONS.md](LESSONS.md) says how to add one and how to read them all.

A lesson becomes a guard in this order:

1. If a machine can catch it, make it a lint rule or a test.
2. If it needs judgment, add it to the skill of the role that made the mistake.
3. Add it to this file only if every role needs the line.

Pruning still applies, so this file only holds what every role needs.

## Honest limits

- Zero findings is the aim, not a promise. Testing can show bugs, but never prove there are none.
- The checks always run. A clean result is only real when the checks ran on the exact commit.
- Guidelines help the builder. The automatic checks are what make the bar hold every time.

## Sources used

- Anthropic, Best practices for Claude Code: https://code.claude.com/docs/en/best-practices
- OpenAI Codex, Custom instructions with AGENTS.md: https://developers.openai.com/codex/guides/agents-md
- GitHub, Best practices for Copilot tasks: https://docs.github.com/en/copilot/tutorials/coding-agent/get-the-best-results
- Skyy's Paperclip files: "The Craft of Good Code" and "GOALS, Sky High Infinite Techwork".

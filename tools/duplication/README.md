# Check for new copies

Before opening a section PR, include the latest main and run these commands from the repo root.

```sh
npm ci --prefix tools/duplication --ignore-scripts --no-audit --no-fund
node --test tools/duplication/check.test.mjs
node tools/duplication/check.mjs "$(git rev-parse origin/main)"
```

The check reads commits, including the baseline in each commit. It ignores uncommitted changes.
Full checks use the pull request or merge group base and the checked-out merge result.
Daily main checks verify the stored count against main itself.

## What it scans

jscpd scans tracked product sources in app, server and shared, excluding test and spec files.
It reads regular UTF-8 files only. It compares TS with TSX and JS with JSX. Keeping these two
families separate preserves TypeScript annotations. A match needs 10 lines and 60 tokens, and
comments don't count.

## What counts as new

The allowed number of new copies is zero. Deleting one copy cannot pay for a different one.

The scanner's report says where copies are now. Git's diff says where each of those lines was
in the base. A match is old when both of these are true:

1. More than half the lines on **each** side were already in the base, in the same file.
2. The two places they came from shared at least as many lines of code then as they do now.

Spaces and comments are ignored when counting shared lines. Anything else is a new copy, and
the check names the lines where it starts.

Git can't always tell a new copy from the old one. Change a line in an old copy and add a whole
one beside it, and Git may call the new one old. So the check also counts lines. An old match is
blocked when more than half of its lines now stand once more in the same file than they did in
the base, in the same order and within a stretch twice as long as the match. If the failure names
the old copy, the other one is the new one.

So these pass:

- Adding, changing or removing lines inside one copy, or the same lines in all of them.
- Making the same change to a line in both copies, when they share no more lines than before.
- Moving a copy inside its file, or moving and renaming the whole file.

These fail:

- A new copy, including one more copy of something that is already there twice.
- Adding the same new line of code to both copies. Put the shared part in one place instead.
- Copying a block into another file, even if the first one is deleted.
- Editing an old copy and adding a whole copy to the same file.
- Pasting a file that is mostly the same as an old copy below that copy in the same file.

Git treats a deleted file and an added file as a move when they are at least 50% alike.
It may miss a move that comes with a large rewrite, and a large rewrite of one copy can drop
below half. Both may need the copy to be removed.

The check judges only what the scanner reports. A pasted piece that is under 10 lines or 60 tokens
when set against every other copy is not reported, so it can pass.

## The stored count

`duplication` in `metrics/speed-baseline.json` counts scanner matches. Editing just one side can
split one old match into two shorter ones. If the check asks you to set the count, commit the
printed number in the same PR, including on a drop. Changing the number cannot authorize new
code duplication. Loosening the rule requires Skyy's written approval.

## Changing the scanner

A new jscpd version or new scan settings can count the base differently. The check then stops
with "Stale duplication limit on base", because the new tool reads the old code and finds another
number. That is meant to happen: it cannot pass by itself. Ask for Skyy's written approval,
since it changes what the rule catches.

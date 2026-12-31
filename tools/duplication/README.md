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

jscpd scans tracked product sources in app, server and shared, excluding test and spec files.
It compares TS with TSX and JS with JSX. Keeping these two families separate preserves
TypeScript annotations. A match needs 10 lines and 60 tokens in weak mode (comments ignored).

The allowed number of new copies is zero. Deleting one copy cannot pay for a different one.
An unchanged fingerprint must still belong to the same file pair. Git pairs deleted and
added paths as candidate renames at its standard 50% file similarity. An edited rename
(such as a moved file with new imports) must also retain more than half the lines of the
old match in the moved range. Keeping the original file and copying its code elsewhere
does not qualify as a rename. Git may miss a move coupled with a large rewrite.
For an edited match, more than half the lines on **each** side must come from that old
region, ignoring whitespace. A large rewrite may therefore need to be deduplicated.
Surviving fragments together cannot exceed the original match's token count.

The stored number counts scanner matches. Editing just one side can split one old match
into two shorter ones. If the check asks you to set `duplication` in
`metrics/speed-baseline.json`, commit the printed count in the same PR, including on a drop.
Changing the number cannot authorize new code duplication. Loosening the rule requires
Skyy's written approval.

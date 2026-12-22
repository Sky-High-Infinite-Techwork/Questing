# post-result

Post a lease or a tip-bound role result on a Questing pull request, or check if a tip is ready.

Any seat can run it from a normal terminal: a Grok, Claude or GPT agent, or a person. It needs Python 3 and a GitHub login, from `gh auth login` or GH_TOKEN. It uses only the Python standard library. It never prints the token.

## What it refuses

- A SHA that is not the PR head any more.
- A closed or merged PR.
- For check roles (critic, shield, probe, compliance): a post from the seat that built the PR, or a PR where the builder seat is unknown.
- For check roles on a normal PR: a result that used the builder's model.
- A lease when another seat already holds it. On a risky PR into main, each check role has two lease slots.

## Builder lines

Put these in the PR body, each on its own line:

```
Builder seat: claude-2
Builder provider: claude
Builder model: sonnet
Risky: no
```

If the builder seat is missing, the script looks at the claim on the linked job issue: its owner label, or the same lines there.

## Commands

Take a lease:

```
python3 tools/post-result/post_result.py lease --pr 28 --role probe --sha <40-char sha> --seat brother --provider human --model human
```

Post a result, with findings in a file:

```
python3 tools/post-result/post_result.py result --pr 28 --role probe --sha <40-char sha> --seat brother --provider human --model human --verdict pass --final --file findings.md
```

Use `--final` only for the big final pass on the section-to-main PR.

Check if the role results on the current head are ready:

```
python3 tools/post-result/post_result.py gate --pr 28
```

Add `--dry-run` to check and print without posting.

## The gate check

- critic, shield and probe each need a pass on the current head from a seat other than the builder.
- A PR into main is the section-to-main PR. There, each of those roles needs a pass marked `Final: yes`.
- A risky PR into main needs two passes per role. At least one passing reviewer must be from a different company than the builder, or a human.
- A PR into a section branch needs one pass per role, from a different seat using a different model.
- A compliance fail blocks. A missing compliance result does not.
- The gate check does not read CI. Also check that every required CI check is green on the head.

## Tests

```
python3 tools/post-result/test_post_result.py
```

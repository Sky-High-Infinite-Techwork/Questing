# The job dispatcher

It asks for the reviews that a pull request into main needs, moves an ask on when a seat does not start, and posts one notice on a job that nobody has touched for 2 hours. It is plain Python with no AI. It runs in the "River dispatcher" workflow, and only from main.

It never changes a claim, an owner or a job's labels. It stays silent while an open issue has the `pause-all` label.

## What it does not do

- **The second reviewer on a risky pull request.** It fills one place for each role. The other place is still asked for by hand, with `tools/post-result/wake.py send`. When several companies built it, each reviewer covers what the others built, and the second one covers the rest.
- **A role that a person left out.** When a person asked for some roles by hand and nobody ever took another one, that one stays theirs to ask for. That holds after the dispatcher's own asks too: the first ask on a commit decides whose it is.
- **A pull request it can't read.** When GitHub refuses a read or sends an answer in an unexpected shape, that one is left out of the run, and the others go on.
- **A pull request with no reviewer left.** After every seat was asked, or after round 6, it says nothing. Issue #464 covers what happens then.
- **An error's own words in the log.** They can repeat a public comment, so the log gives a fixed reason and the command that shows the rest.

## Who built it, and is it risky

It uses the review gate's own answer to both. The builders are everyone named in the pull request, in the claims on its job and in its parts. A pull request is risky when its text says "Risky: yes", when its job has the `risky` label, or when it changes a risky file. When the answer can't be read, nobody is asked on that run: the builder may be named only in a claim, so the pull request's own text is no safe stand-in. The same holds while an ask is being sent. Only a refusal about one seat, such as "already asked", or a clear no from GitHub to a step of its ask, moves on to the next seat. When something can't be read, that pull request waits for the next run, and the others go on. A missing answer is never a yes or a no: without a clear "not a draft", a list of labels, its text or a usable number, a pull request gets no ask. In the same way a job gets no stuck notice while a piece of it, or of the work on it, can't be read. The log never repeats a number that can't be used.

Each run looks at each role again. A place can open after the first ask: a lease runs out, or a job turns out to be risky and the builder's own company no longer counts. That holds for a seat that was asked, too: on a risky pull request the first place needs a reviewer from another company. Then that role is asked for, once, under the same 5-minute rule.

## On and off

It is off until the Actions secret `DISPATCHER_BOT_TOKEN` exists on this repository. Only Skyy adds it. Never paste a token into a chat, an issue or a file.

- **Off at once:** Actions, River dispatcher, the menu, "Disable workflow".
- **Off for good:** delete the secret, then delete the token on the account that made it.

The token needs to read and write issues and pull requests on this repository, and nothing else. GitHub has no permission for check results on a fine-grained token. If it refuses that read, the run reads them with GitHub's own Actions token, which can only read. The asks are posted by the account that made it. Pick one whose comments the review seats answer: a seat that skips its own account's comments never starts on an ask from that account.

With a token for this repository only, it can't read the usage board in the private ops repository. Then Grok is never asked, and a seat that ran out of usage is passed over only after the 5-minute wait.

## What a run costs

GitHub counts calls per account, not per token, and a normal account gets 5,000 an hour. So the dispatcher shares its calls with everything else that uses the same account. The review gate uses GitHub's own Actions token, which has a separate limit. The dispatcher touches that limit only for check results that its own token may not read.

| Part of a run | Calls |
| --- | --- |
| Every run | 3 |
| Each ready pull request into main | 1. When an ask could go out: 1 for the checks, and once they are green 1 or 2 more for reviews from before main came in |
| When an ask could go out, or a role's only check might be the builder's own | about 10 to 40 more, to read the review gate's own answer |
| Scheduled runs only: the claimed jobs | 1 for the list and 2 for the pull requests, then 1 for each job that is not on hold |
| Scheduled runs only: a linked pull request that changed since the job's last known work | 2 more, and 1 for each further 100 things that happened on it |
| Scheduled runs only: a job that needs the full read | 5 more |
| An ask, sent or refused | about 15 to 50, more for a big pull request |

It keeps this low in five ways:

- Only team comments on pull requests, finished checks and the schedule start a run. A trigger that fires often, like the review gate, would cost thousands of calls a day.
- A job that was already reported and has not changed skips the full read.
- A refused ask waits 10 minutes, then 20, 40 and 60, unless the pull request's commit, text or checks change. The waits are kept in the Actions cache. A run that a comment started can read them but not save them, so a new wait can start one scheduled run late.
- The gate's answer is read last, and not while every ask is under 5 minutes old. When no ask goes out, it is kept for the same waits, until the commit or the text changes, and then the checks aren't read either. A job that gets the `risky` label or a new builder in that time is noticed when the wait ends, at most 60 minutes later. A place that opens is noticed at once. An answer that could not be read waits the same way before it is tried again.
- When the account has fewer than 1,000 calls left this hour, the run stops before it reads anything.

## Tests

`python3 tools/dispatcher/test_dispatch.py`. They use a fake GitHub and no network.

#!/usr/bin/env python3
"""Post a lease or a tip-bound role result on a Questing pull request, and check a tip before merge.

Any seat can call this from a normal terminal: a Grok, Claude or GPT agent, or a person.
It needs Python 3 and a GitHub login. The login can be GH_TOKEN, or the gh CLI login (gh auth login).
It uses only the Python standard library, and git for a lease and when results on an older commit may still count.

Every lease and result names the seat (one per agent or person, like claude-2 or brother)
and the provider (claude, gpt, grok, human or openrouter).

It refuses to post unless the SHA you give is still the pull request head.
For check roles (critic, shield, probe, compliance) it also refuses when the posting seat
built the PR, or when it cannot tell which seat built it.
It never prints the token.

Examples:
  python3 tools/post-result/post_result.py lease  --pr 24 --role probe --sha <40-char sha> --seat grok --provider grok --model grok-4.7 --proof setting
  python3 tools/post-result/post_result.py result --pr 24 --role probe --sha <40-char sha> --seat brother --provider human \
      --verdict pass --file findings.md
  python3 tools/post-result/post_result.py gate   --pr 24
  python3 tools/post-result/post_result.py network
  python3 tools/post-result/post_result.py network --pr 24 --sha <40-char sha> --seat dot --provider gpt
"""

import argparse
import http.client
import json
import os
import re
import socket
import ssl
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

DEFAULT_REPO = "Sky-High-Infinite-Techwork/Questing"
API = "https://api.github.com"
HISTORY_URL = "https://github.com/%s.git"  # where the history comes from, to tell whether an older result still counts
GIT_SECONDS, FETCH_TRIES, FETCH_WAIT = 60, 2, 3
MAX_LINKS = 40  # more links than this on the way to one file go round in a circle
# How git says that it checked GitHub's certificate and did not trust it, or has no list of who to trust. A connection that
# only broke off, or a check that could not be finished, says something else.
UNTRUSTED = re.compile(r"certificate problem|certificate verif|server verification failed|certificate file"
                       r"|certificate subject name|peer certificate|CA cert|SEC_E_UNTRUSTED_ROOT|SEC_E_WRONG_PRINCIPAL|SEC_E_CERT_|CERT_TRUST_IS_(?!OFFLINE)", re.I)
# Where the computer's own git settings say who to trust, and the only values that are passed on: a trusted path, or one
# of these.
TRUST_SETTINGS = ("http.sslCAInfo", "http.sslCAPath", "http.sslBackend")
TLS_BACKENDS = ("openssl", "gnutls", "schannel", "secure-transport", "mbedtls", "wolfssl", "rustls")
# All that git gets from this computer: where programs are, and how to reach the internet. Never a login. A name that
# isn't here stays out, so a new kind of login can't slip through.
GIT_NEEDS = ("PATH", "SYSTEMROOT", "TMPDIR", "TEMP", "TMP")
FETCH_NEEDS = ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy")
# Who to trust, also for a download. See trusted_path for which paths count.
TRUST_NEEDS = ("GIT_SSL_CAINFO", "GIT_SSL_CAPATH", "SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE")
ROLES = ("orchestrator", "builder", "critic", "shield", "probe", "compliance",
         "plan-check", "phone-check", "fix-round", "incident-note", "feature-video")
PROVIDERS = ("claude", "gpt", "grok", "human", "openrouter")
# OpenRouter is only the road to a model, so it proves nothing by itself. Only these makers count as an outside
# company there. A new one must be added by hand, and never Anthropic, OpenAI, xAI, Google, or a router like
# "openrouter/auto", which can pass the job to any of them.
OUTSIDE_MAKERS = ("moonshotai", "minimax", "z-ai")
SEAT_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,30}$")
# Whose seat each AI seat name is. A second session of a seat adds a number from 2 up: dot-2, duet-14. Add a new seat here
# before its first job. OpenRouter seats are named after the maker of their model.
AI_SEATS = {"claude": ("duet", "claude"), "gpt": ("dot", "gpt"), "grok": ("grok", "nix", "ranger"),
            "openrouter": tuple("openrouter-" + maker for maker in OUTSIDE_MAKERS)}
# A name that reads as an AI's seat, which no person may use: one of those names, or openrouter, with no letter after it.
AI_SEAT_NAME = re.compile(r"(?:%s)(?![a-z])" % "|".join(["openrouter"] + [seat for seats in AI_SEATS.values() for seat in seats]))
VERDICTS = ("pass", "fail")
SHA_RE = re.compile(r"^[0-9a-f]{40}$")
RESULT_MARK = re.compile(r"(<!-- questing-result role=(\S+) sha=)([0-9a-f]{40})(?= seat=)")
SETTLE_SECONDS = 10
LEASE_MINUTES = 30
LEASE_LIFE = timedelta(minutes=LEASE_MINUTES)
CLAIM_MINUTES = 10  # a claim to answer an ask, with no answer after this long, was left behind by a session that stopped
# Only comments from these author associations count as leases, results or claims.
# Anyone can comment on a public repo, so comments from outside accounts are ignored.
TRUSTED_ASSOCIATIONS = ("OWNER", "MEMBER", "COLLABORATOR")
# A PR into main that changes one of these is risky, even if its body says "Risky: no". See risky_file.
RISKY_WORDS = (r"auth|authn|authz|authorization|authentication|oauth|log-?ins?|log-?outs?|sign-?(?:in|up|out|off)s?|sessions?|"
               r"identity|id-?check|passwords?|passcodes?|credentials?|secrets?|tokens?|keys?|permissions?|polic(?:y|ies)|"
               r"safety|sos|pay|refunds?|ledger")
RISKY_PATHS = re.compile(
    # What decides how work is checked: GitHub's own settings, the tools, the skills and the rule files.
    r"^\.github/|(^|/)tools/|(^|/)\.(agents|claude|codex)/|(^|/)\.mcp\.json$|(^|/)(AGENTS|CLAUDE)\.md$|"
    r"^(START-HERE|QUALITY|PRE-BUILD|SECURITY|FIX-THE-CAUSE)\.md$|"
    # Money, the database and the shared contract.
    r"stripe|payment|payout|checkout|billing|wallet|(^|/)prisma/|migration|schema\.prisma|(^|/)db/|(^|/)shared/|"
    # Accounts, access and safety. A word counts on its own, so "author" and "monkey" don't.
    r"(^|/)server/src/accounts/|\.rules$|(?<![a-z])(?:" + RISKY_WORDS + r")(?![a-z])", re.I)
# Roles that check someone else's work. The team that built the PR may never post these.
CHECK_ROLES = ("critic", "shield", "probe", "compliance", "plan-check", "phone-check")
LABEL_SEATS = {"orch:grok": ("grok", "grok"), "orch:duet": ("duet", "claude"), "orch:dot": ("dot", "gpt")}
BUILDER_LINE = re.compile(r"^[^\S\n]*(?:[-*][^\S\n]*)?[*_`]*builder[ -](seat|team|provider|model)(?:[^\S\n]|[*_`])*:(.*)$", re.I | re.M)
RISKY_LINE = re.compile(r"^[ \t]*(?:[-*][ \t]*)?risky[ \t]*:[ \t]*\**[ \t]*(yes|no)\b", re.I | re.M)
NOTE_PR_LINE = re.compile(r"^[\s>#*-]*branch(?: or pr)?[\s*]*:.*", re.I | re.M)
NOTE_WAITS_FOR = re.compile(r"\b(?:depends on|blocked by|waits? for|after|before)\s+(?:PR\s*)?#?\d+", re.I)
NOTE_PR_NAME = re.compile(r"/pull/\d+|\bPRs?\s*#?\d+", re.I)
# The whole line of a job that just started: "Branch or PR: claude/my-branch, no PR yet". Any other word on it could mean
# that the work goes in through someone else's PR. A branch needs a slash here, so "none" or "n/a" is not taken for one.
NOTE_NO_PR_YET = re.compile(
    r"[\s>#*-]*branch(?: or pr)?[\s*]*:[\s*]*(`?)[a-z0-9][\w.-]+(?:/[a-z0-9][\w.-]*)+\1, no PR(?: yet)?\.?\s*", re.I)
FINAL_ROLES = ("critic", "shield", "probe")
# The top models. A final critic, shield or probe pass counts only when it names one of its provider's, in full. This
# proves the name, not which model really ran. Change a line here when a provider's top model changes.
FINAL_MODELS = {
    "claude": ("claude-fable-5-2",),
    "gpt": ("gpt-6.3-astra",),
    "grok": ("grok-4.7",),
    "human": ("human",),
    "openrouter": ("moonshotai/kimi-k3.1-pro", "minimax/minimax-m4", "z-ai/glm-5.4"),  # as in openrouter_review.py
}
# Owner settings that count as model proof for a final check when a run has no record of its own. They never say which
# model built something: a builder names its own model, and builder lines without one are refused.
# GPT: Vin's task setting, accepted by Skyy, Dec 27, 2026. Grok: Skyy's Grok setting, accepted Dec 28, 2026, 6:29 AM MT.
SETTING_PROOF = {
    "gpt": "gpt-6.3-astra",
    "grok": "grok-4.7",
}
# Every model a builder or a checker may name: one id each, and the other ways it is written. Case, spaces, dots and a
# leading "claude-" make no difference. Add a new model before its first job. Never remove one, and never move a short name
# like "opus" to a newer model, because merged PRs still use them. OpenRouter models are read by known_model.
KNOWN_MODELS = {
    "claude": {"claude-fable-5-2": ("fable",), "claude-opus-5-6": ("opus",), "claude-sonnet-5-6": ("sonnet",),
               "claude-haiku-5-5": ("haiku",)},
    "gpt": {"gpt-6.3-astra": ("gpt-6.3",), "gpt-6.2-sol": ("sol", "gpt-6.2"), "gpt-6": (), "gpt-5": ()},
    "grok": {"grok-4.7": ("grok", "grok-bot", "grok-4.7-high-fast")},
    "human": {"human": ()},
}
# What a pass on the builder's own model must fill in: why no other company could do the check.
ALONE_LINE = "No other company"
# What a final probe pass must fill in, one line each. This proves the lines are there, not that the work was done.
PROBE_LINES = ("Full checks", "Path", "Errors tried", "Not tested")
# Checks that one seat records once, on a risky PR too.
SINGLE_ROLES = ("plan-check", "phone-check")
# What a phone-check pass must fill in: what the seat checked, when a PR changes phone-journeys.yml itself.
PHONE_LINES = ("Phone run",)
# What a plan-check pass must fill in: the link to the section plan's passed check, which is a comment or a review on a
# PR in the ops repo.
PLAN_LINES = ("Plan check",)
PLAN_LINK = re.compile(r"(?:^|(?<=[\s<(\[*_`]))https://github\.com/SkyyPlayz/Questing-Ops/(?:pull|issues)/[1-9]\d*"
                       r"#(?:issuecomment|pullrequestreview)-[1-9]\d*(?=[\s>)\]*_`.,;]|$)", re.I)
# Answers that say nothing, once punctuation is gone. "Nothing" is a real answer for "Not tested" only.
UNFILLED = ("", "tbd", "todo", "none", "nothing", "no", "n a", "na", "not applicable", "not run", "not tested",
            "skipped")


class Refused(Exception):
    """The post must not happen. The message says why. status is the HTTP status, when GitHub answered."""

    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status
        self.note = ""  # when to try again, when GitHub said so


class NoTrust(Refused):
    """This computer can't make a connection that proves it is GitHub, so it can't check any pull request now."""

    def __init__(self, where):
        super().__init__("%s can't make a secure connection to GitHub from here (its certificate is not trusted). "
                         "Take no lease and no new job in this run. On the usage board, show your seat as out for this "
                         "run only, with the reason \"no secure connection\". That is not the same as out of usage, and "
                         "your next run starts with this check again. Fix the cause on this computer. Never turn the "
                         "certificate check off." % where)


class Unfinished(Refused):
    """The connection check has no answer: it proves neither that this computer is fine, nor that it is broken."""

    def __init__(self, why):
        super().__init__("The check could not finish: %s. This does not show that your seat is broken, so don't show it as "
                         "out. Take no lease until this check passes. Try again in a few minutes." % why)


class Uncertain(Refused):
    """A change was sent, and nobody can tell from here whether GitHub made it."""

    def __init__(self, what, status=None):
        super().__init__("%s. It may have gone through. Check the PR before you retry." % what, status)


# What an answer of the wrong shape sets off, when nothing checked its shape before it was used.
UNREADABLE = (AttributeError, IndexError, KeyError, TypeError, ValueError)


def utc_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def get_token():
    for name in ("GH_TOKEN", "GITHUB_TOKEN"):
        value = os.environ.get(name)
        if value:
            return value
    try:
        out = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, timeout=20)
        if out.returncode == 0 and out.stdout.strip():
            return out.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        pass
    return None


def api(method, path, token, body=None):
    """Call GitHub. A refused read of this repo's check results is tried once more with the spare token, if there is one.

    GitHub has no "Checks" permission for fine-grained tokens, so the dispatcher's own token may not read them.
    """
    try:
        return api_call(method, path, token, body)
    except Refused as err:
        spare = os.environ.get("CHECKS_READ_TOKEN", "").strip()
        # The whole address, so a file that is named check-runs is not mistaken for the list.
        repo = re.escape(os.environ.get("GITHUB_REPOSITORY", ""))
        is_checks = re.fullmatch("/repos/%s/commits/[^/]+/check-runs" % repo, path.split("?", 1)[0], re.I)
        if err.status != 403 or method != "GET" or not is_checks or spare in ("", token):
            raise
    return api_call(method, path, spare)


def api_call(method, path, token, body=None):
    return api_answer(method, path, token, body)[1]


NEVER_OPENED = (socket.gaierror, ConnectionRefusedError)


def limit_note(code, headers):
    """When to try again, from GitHub's own answer that this login asked too much. Empty for every other no."""
    if code not in (403, 429) or headers is None:
        return ""
    wait, reset = headers.get("Retry-After") or "", headers.get("X-RateLimit-Reset") or ""
    if re.fullmatch(r"[0-9]{1,6}", wait):
        return ", and says to try again in %s seconds" % wait
    if headers.get("X-RateLimit-Remaining") == "0" and re.fullmatch(r"[0-9]{1,10}", reset):
        return ", and its limit for this login resets at %s" % datetime.fromtimestamp(
            int(reset), timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return ""


def api_answer(method, path, token, body=None):
    """(HTTP status, answer, GitHub's own time or None)."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    req.add_header("User-Agent", "questing-post-result")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    # A question can fail and leave nothing behind. A change can't: GitHub may have made it before the answer got lost.
    # Only a no from GitHub, or a connection that never opened, shows that nothing happened.
    changes = method != "GET" and path != "/graphql"  # this file only asks questions there

    def failed(what, sure=False, status=None):
        return Uncertain(what, status) if changes and not sure else Refused(what + ". Nothing was posted.", status)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw, status, date = resp.read(), resp.status, resp.headers.get("Date")
    except urllib.error.HTTPError as err:
        note = limit_note(err.code, err.headers)
        refused = failed("GitHub answered %s on %s %s%s" % (err.code, method, path, note), 400 <= err.code < 500, err.code)
        refused.note = note
        raise refused
    except urllib.error.URLError as err:
        if isinstance(err.reason, ssl.SSLCertVerificationError):
            raise NoTrust("GitHub's API")
        raise failed("Could not reach GitHub (%s)" % err.reason, isinstance(err.reason, NEVER_OPENED))
    except (OSError, http.client.HTTPException) as err:
        if not changes:
            raise
        raise failed("The connection broke before GitHub answered %s %s (%s)" % (method, path, type(err).__name__))
    try:
        answer = json.loads(raw.decode() or "null")
    except ValueError:
        raise failed("GitHub sent an answer that is not valid JSON on %s %s" % (method, path))
    if method == "GET" and (status != 200 or answer is None):  # every question this tool asks has an answer
        raise failed("GitHub sent no answer on %s %s (it said %s)" % (method, path, status))
    try:
        now = parsedate_to_datetime(date)
    except (TypeError, ValueError):  # no date, or one that can't be read
        now = None
    return status, answer, now if now and now.tzinfo else None


def claim_history(repo, num, token):
    """Comments on a linked job issue, trusted or not.

    Every named seat is excluded, even when the author association is missing or unknown.
    Over-excluding is safe. Untrusted comments still grant nothing else.
    """
    comments, page = [], 1
    while True:
        batch = api("GET", "/repos/%s/issues/%d/comments?per_page=100&page=%d" % (repo, num, page), token)
        if not isinstance(batch, list) or not all(isinstance(c, dict) for c in batch):
            raise Refused("GitHub sent a comment list that could not be read on issue #%d. Nothing was posted." % num)
        if any(not isinstance(c.get("body"), str) for c in batch):
            raise Refused("a comment on issue #%d has a body that could not be read" % num)
        comments.extend(batch)
        if len(batch) < 100:
            return comments
        page += 1


def trusted(comment):
    return (comment.get("author_association") or "").upper() in TRUSTED_ASSOCIATIONS


def whole_comment(c):
    """Whether this item has everything that this tool reads from a comment."""
    return (isinstance(c, dict) and type(c.get("id")) is int and c["id"] > 0 and isinstance(c.get("body"), str)
            and isinstance(c.get("author_association"), str) and parse_time(c.get("created_at")) is not None)


def list_comments(repo, pr, token):
    """Comments on an issue or PR, keeping only those from trusted accounts."""
    comments, page = [], 1
    while True:
        batch = api("GET", "/repos/%s/issues/%d/comments?per_page=100&page=%d" % (repo, pr, page), token)
        # A comment that says nothing about who wrote it can't just be left out: it may hold a fail.
        if not isinstance(batch, list) or not all(whole_comment(c) for c in batch):
            raise Refused("GitHub sent a comment list that could not be read on issue or PR #%d. Nothing was posted." % pr)
        comments.extend(c for c in batch if trusted(c))
        if len(batch) < 100:
            return comments
        page += 1


def get_pull(repo, pr, token):
    """The PR. Refused when a part is missing that decides which rules it gets, because a missing part would read as the
    easy answer: not into main, no label, not merged."""
    pull = api("GET", "/repos/%s/pulls/%d" % (repo, pr), token)
    pull = pull if isinstance(pull, dict) else {}
    head, base, labels = pull.get("head"), pull.get("base"), pull.get("labels")
    if not (isinstance(head, dict) and SHA_RE.match(str(head.get("sha")).lower())
            and isinstance(base, dict) and isinstance(base.get("ref"), str) and base["ref"]
            and pull.get("state") in ("open", "closed") and isinstance(pull.get("merged"), bool)
            and isinstance(pull.get("body", 0), (str, type(None)))
            and isinstance(labels, list) and all(isinstance(l, dict) and isinstance(l.get("name"), str) for l in labels)):
        raise Refused("GitHub's answer for PR #%d could not be read. Nothing was posted. Try again." % pr)
    return pull


def head_sha(repo, pr, token):
    pull = get_pull(repo, pr, token)
    return pull["head"]["sha"].lower(), pull["state"], pull["merged"]


def check_head(repo, pr, sha, token):
    head, state, merged = head_sha(repo, pr, token)
    if merged or state != "open":
        raise Refused("PR #%d is not open. Nothing was posted." % pr)
    if head != sha:
        raise Refused("SHA %s is not the head of PR #%d any more (head is %s). Nothing was posted. "
                      "Review the new head instead." % (sha, pr, head))


def base_ref(repo, pr, token):
    return get_pull(repo, pr, token)["base"]["ref"]


BY_A_PERSON = ("human claim", "human claim on a part")  # what builder_info says when a person built some of it


class Builders(tuple):
    """What builder_info says: (seats, providers, where, risky, models).

    proven holds the providers that a merged part PR, or a trusted claim on a job of this PR, names with all three lines.
    why_risky says what made the PR risky, when its body didn't.
    """
    proven = frozenset()
    why_risky = ""


def risky_file(path):
    """True when a change to this file needs the risky checks. A name like signIn.ts is read as sign-in.ts too."""
    path = path.replace("_", "-")
    return any(RISKY_PATHS.search(p) for p in (path, re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "-", path)))


def why_risky(repo, pull, pr, risky_jobs, token):
    """Why a PR into main is risky, whatever its body says. Empty when nothing says so."""
    if risky_jobs:
        return "job #%d is labelled risky" % min(risky_jobs)
    try:
        files = changed_files(repo, pull, pr, token)
    except Refused:
        return "the changed files could not be read"  # fail safe
    if len(files) >= MOST_FILES:
        return "it changes more files than GitHub lists"
    return next(("it changes %s" % f for f in files if risky_file(f)), "")


def builder_info(repo, pr, token, fail_closed=True):
    """The Builders of this PR: (seats, providers, where, risky, models).

    The exclusion set is every seat named in a claim on a job this PR did: GitHub's closing and
    connected issues, and the ones the PR body says it finishes or is part of. Any other issue of this
    repo that the body names, or that mentions the PR, counts too, unless it is clearly another job:
    not a part (sub-issue) of a linked job, and its handoff note names a different PR, or says that it is still open on
    another branch with no PR yet, or another merged PR finished it. A 'Builder seat:' line in the PR body can add a builder,
    but it is never proof on its own.
    A PR that takes other PRs' work into main, like a section, also counts everyone who built one of
    its parts, and every issue that its body names. See brings_parts and section_parts.
    where is "human claim" when a person did the job this PR finishes, and "human claim on a part" when a person built
    something else in it. Either way no person may check it. Only the first explains a missing seat or model.
    """
    pull = get_pull(repo, pr, token)
    body = pull.get("body") or ""
    seats, provs, models = builder_names(body)
    risky = None
    m = RISKY_LINE.search(body)
    if m:
        risky = m.group(1).lower() == "yes"
    where = "PR body" if seats else "linked issue claim"
    models_found, proven = set(models), set()
    try:
        strict_linked, loose_linked = linked_job_issues(repo, pr, token)
    except Refused:
        if fail_closed:
            raise
        strict_linked, loose_linked = [], []
    strict = set(strict_linked or []) | set(strict_body_refs(repo, body))
    jobs = strict | set(job_refs(repo, body))
    named = set(issue_refs(repo, body))
    in_text = named | set(issue_refs(repo, pull.get("title")))
    parts, part_jobs, finished_parts, tree = [], set(), set(), set()
    texts, claim_texts = [("the text of PR #%d" % pr, body)], []
    # A part can be finished long before its section's PR opens, and get there without a PR of its own. So every issue
    # the section names is a job of it, and its finished sub-issues are read like any other job's. A plain PR that had
    # other PRs merged into its branch is read the same way.
    has_parts, roots = goes_into_main_as_section(pull), jobs
    try:
        has_parts = brings_parts(repo, pull, token)
        if has_parts:
            roots = jobs | named
            parts, finished_parts, tree = section_parts(repo, pull["head"]["ref"], roots, token)
    except Refused as err:
        if fail_closed:
            raise Refused("Could not read who built the parts of this PR (%s). Cannot prove who built PR #%d, so "
                          "the builder check fails closed. Nothing was posted. Retry later." % (err, pr))
    for part in parts:
        part_jobs |= part["jobs"] | part["named"]
        seats |= part["seats"]
        provs |= part["provs"]
        proven |= named_in_full(part["body"])
        texts.append(("the text of PR #%d" % part["number"], part["body"]))
        models_found |= part["models"]
    roots |= part_jobs
    ours = roots | finished_parts
    linked = sorted(ours | named | set(loose_linked))
    claimed = set()
    human = human_part = False
    real = False
    risky_jobs = set()
    for num in linked:
        try:
            issue = api("GET", "/repos/%s/issues/%d" % (repo, num), token)
        except Refused as err:
            if is_gone(err):
                continue  # not found or deleted, so not a job issue
            if not fail_closed:
                continue
            raise Refused("Could not read candidate issue #%d (%s). Cannot prove who built "
                          "PR #%d, so the builder check fails closed. Nothing was posted. Retry later." % (num, err, pr))
        try:
            if not isinstance(issue, dict) or issue.get("number") != num:
                raise Refused("the answer was not issue #%d" % num)
            if "pull_request" in issue:
                if not isinstance(issue["pull_request"], dict):
                    raise Refused("issue #%d has a pull request marker that could not be read" % num)
                continue  # a pull request is not a job issue
            if issue.get("body") is not None and not isinstance(issue.get("body"), str):
                raise Refused("issue #%d has a body that could not be read" % num)
            labels = issue.get("labels")
            if not isinstance(labels, list) or not all(
                    isinstance(l, str) or (isinstance(l, dict) and isinstance(l.get("name"), str)) for l in labels):
                raise Refused("issue #%d has labels that could not be read" % num)
            claim_comments = claim_history(repo, num, token)
        except Refused as err:
            if not fail_closed:
                continue
            raise Refused("Could not read linked issue #%d or its claim history (%s). Cannot prove who built "
                          "PR #%d, so the builder check fails closed. Nothing was posted. Retry later." % (num, err, pr))
        if num not in ours and not is_part_of(issue, roots | tree):
            # Another job that only talks about this PR, or that this PR only talks about, did not build it. "No PR yet"
            # clears only the first kind. Work can get into a PR without one of its own, and then this PR's text says so.
            # A reopened job was finished once, so its work may already be here.
            names_other, noted = other_prs_in_notes(claim_comments, pull, pr)
            if names_other or (num not in in_text and issue.get("state") == "open"
                               and issue.get("state_reason") != "reopened" and has_no_pr_yet(claim_comments, pull)):
                continue
            if issue.get("state") == "closed":
                try:
                    if done_by_other_pr(repo, num, pull, noted, token):
                        continue
                except Refused as err:
                    if fail_closed:
                        raise Refused("Could not read which PR finished issue #%d (%s). Cannot prove who built PR #%d, so the "
                                      "builder check fails closed. Nothing was posted. Retry later." % (num, err, pr))
        is_strict = num in strict
        is_job = num in ours  # its claim says who built what this PR brings in. Only a strict one proves this PR's job
        for label in labels:
            name = ((label.get("name") if isinstance(label, dict) else str(label)) or "").lower()
            if name in LABEL_SEATS:
                claimed.add(LABEL_SEATS[name][0])
                seats.add(LABEL_SEATS[name][0])
                provs.add(LABEL_SEATS[name][1])
            if name == "risky" and is_job:
                risky_jobs.add(num)
            if name == "who:human" and is_job:
                # Issue labels can only be set by collaborators, so this is a trusted actor's label.
                provs.add("human")
                human = human or is_strict
                human_part = True
                real = real or is_strict
        for c in claim_comments:
            text = c.get("body") or ""
            found, claim_provs, claim_models = builder_names(text)
            claimed |= found
            seats |= found
            if trusted(c) and is_job and BUILDER_LINE.search(text):
                claim_texts.append(("a claim on issue #%d" % num, text))
                real = real or is_strict and bool(found)
                provs |= claim_provs
                proven |= named_in_full(text)
                models_found |= claim_models
        found = builder_names(issue.get("body") or "")[0]
        claimed |= found
        seats |= found
    if fail_closed and not real:
        raise Refused(NO_LINK_MESSAGE % pr)
    if fail_closed:
        check_builder_lines(texts, claim_texts)
        check_parts_known(pr, parts)
        # A person who built any of a section may use another name now, so then no person checks it. provs holds what the
        # section, its parts and the claims on all of its jobs say.
        human_part = human_part or has_parts and "human" in provs
    if fail_closed:
        seats = claimed | seats  # body lines can add a builder, but cannot replace the claim history
        where = "linked issue claim"
        if human:
            where = "human claim"
        elif human_part:
            where = "human claim on a part"
    why = ""
    if risky is not True and base_ref(repo, pr, token) == "main":
        why = why_risky(repo, pull, pr, risky_jobs, token)
        risky = True if why else risky
    builders = Builders((seats, provs, where, risky, models_found))
    builders.proven = frozenset(proven)
    builders.why_risky = why
    return builders


def is_part_of(issue, jobs):
    """True when the issue is a sub-issue of one of these jobs, like a part of the section a PR brings into main."""
    parent = re.search(r"/issues/(\d+)$", issue.get("parent_issue_url") or "")
    return bool(parent) and int(parent.group(1)) in jobs


def other_prs_in_notes(comments, pull, pr):
    """(True when a trusted handoff note's 'Branch or PR:' line names another PR, every number on those lines).

    (False, no numbers) when any such line may mean this PR. A number without the word PR may be an issue, so it is no
    proof on its own. An unclear or missing note gives False, so the job still counts as a builder.
    """
    this_pr = r"\b%d\b" % pr
    branch = (pull.get("head") or {}).get("ref")
    if branch:
        this_pr += r"|(?<![\w/-])%s(?![\w/-])" % re.escape(branch)
    names_other, numbers = False, set()
    for c in comments:
        for line in NOTE_PR_LINE.findall(c["body"]):
            line = NOTE_WAITS_FOR.sub("", line)
            if re.search(this_pr, line, re.I):
                return False, set()
            if trusted(c):
                names_other = names_other or bool(NOTE_PR_NAME.search(line))
                numbers |= {int(n) for n in re.findall(r"(?<![\w/])#(\d+)\b", line)}
    return names_other, numbers


def builds_other_pr(comments, pull, pr):
    """True when a trusted handoff note says that this job is another PR's. The OpenRouter reviewer asks this too."""
    return other_prs_in_notes(comments, pull, pr)[0]


def has_no_pr_yet(comments, pull):
    """True when every 'Branch or PR:' line that the team wrote on a job names another branch and says "no PR yet".

    Such a job only just started, so it did not build this PR. One line that says anything else, or that has this PR's
    branch anywhere in it, like origin/<branch>, gives False, so the job still counts as a builder. So does a claim made
    after the last line, because that builder has not said where its work goes.
    """
    branch = ((pull.get("head") or {}).get("ref") or "").lower()
    lines, unsaid = [], False
    for c in comments:
        found = NOTE_PR_LINE.findall(c["body"]) if trusted(c) else []
        lines += found
        unsaid = not found and (unsaid or bool(builder_names(c["body"])[0]))
    return bool(branch and lines) and not unsaid and all(
        NOTE_NO_PR_YET.fullmatch(line) and branch not in line.lower() for line in lines)


def done_by_other_pr(repo, num, pull, noted, token):
    """True only when another PR that says 'Fixes #num' is merged into main, or into the branch this PR goes into.

    Then this job's work got there without this PR. Its dates prove nothing, because squashed work gets new ones. A PR
    merged into any other branch counts only when the job's own handoff note names it (noted), because this PR may be
    what carries that branch's work along.
    """
    for event in plain_list("/repos/%s/issues/%d/timeline?" % (repo, num), "what happened to this issue", token):
        try:
            if event["event"] != "cross-referenced":
                continue
            other = event["source"]["issue"]
            if ("pull_request" not in other or num not in strict_body_refs(repo, other["body"])
                    or other["repository"]["full_name"].lower() != repo.lower()):
                continue
            found = get_pull(repo, other["number"], token)
            if found["merged_at"] and (found["base"]["ref"] in ("main", pull["base"]["ref"]) or found["number"] in noted):
                return True
        except (KeyError, TypeError, ValueError, AttributeError):
            raise Refused("GitHub sent an answer that could not be read")
    return False


def goes_into_main_as_section(pull):
    """Refuses a PR that GitHub gave without its branches, because a section taken for another PR hides its builders."""
    base, head = (pull[end].get("ref") if isinstance(pull.get(end), dict) else None for end in ("base", "head"))
    if not is_branch(base) or not is_branch(head):
        raise Refused("GitHub sent this PR without a branch name that could be read. Nothing was posted.")
    return base == "main" and head.startswith("section/")


def is_branch(name):
    return isinstance(name, str) and bool(re.fullmatch(r"\S+", name))


def brings_parts(repo, pull, token):
    """True when this PR takes other PRs' work into main: a section, or any branch that had a PR merged into it."""
    if goes_into_main_as_section(pull):
        return True
    head = pull["head"]["ref"]
    if pull["base"]["ref"] != "main" or head == "main":  # a fork's own main. The PRs into our main are not its parts
        return False
    return any(part["merged_at"] for part in merged_into(repo, head, token))


def merged_into(repo, branch, token):
    """The closed PRs into this branch, each checked. Those with a merged_at brought their work here."""
    pulls = plain_list("/repos/%s/pulls?state=closed&base=%s&" % (repo, urllib.parse.quote(branch, safe="")), "the part PRs", token)
    for pull in pulls:
        check_part_pull(pull)
    return pulls


def is_gone(err):
    """True when GitHub says there is no such issue: 404 for one it never had, 410 for a deleted one."""
    return err.status in (404, 410) or str(err) == "404"


def section_parts(repo, branch, jobs, token):
    """(the part PRs merged into this branch, the finished sub-issues below these jobs and its parts, every job seen).

    The merged part PRs say what was built, whatever the section PR's own text says. The jobs are the section's own and
    every other issue that its text names, for work that had no part PR of its own. A branch merged into this one brings
    along the PRs that were merged into it. When there are any, or it is a section, its PR's text is read the same way. A second
    trip to main counts the first trip's parts again, which only asks for more. A part's jobs are read like the section
    PR's own: what GitHub links to it, and what its body says. The sub-issues add people who claimed a part and handed it
    on. One that was opened again counts as finished, because the work it was closed for is still here. One that was never
    finished and has no merged part PR is not in this section yet, but its own finished sub-issues can be.
    A record with a piece missing is refused, because skipping it would hide a builder.
    """
    parts, branches, parents, merged = {}, [branch], sorted(jobs), {}

    def brought(name):
        if name not in merged:
            merged[name] = [pull for pull in merged_into(repo, name, token) if pull["merged_at"]]
        return merged[name]

    for name in branches:  # grows while it is read
        for pull in brought(name):
            if pull["number"] in parts:
                continue
            body = pull["body"] or ""
            seats, provs, models = builder_names(body)
            own = set(linked_job_issues(repo, pull["number"], token)[0] or []) | set(job_refs(repo, body))
            source = pull["head"]
            here = (source["repo"] or {}).get("full_name", "").lower() == repo.lower()
            # Main's own history is not a part, and its builders were checked on the way there.
            here = here and source["ref"] != "main"
            if here and source["ref"] not in branches:
                branches.append(source["ref"])
            carries = here and (source["ref"].startswith("section/") or bool(brought(source["ref"])))
            named = set(issue_refs(repo, body)) if carries else set()
            parents.extend(sorted((own | named) - set(parents)))
            parts[pull["number"]] = {"number": pull["number"], "seats": seats, "provs": provs, "models": models, "body": body,
                                     "jobs": own, "named": named}
    finished = set()
    for job in parents:  # grows while it is read
        try:
            subs = plain_list("/repos/%s/issues/%d/sub_issues?" % (repo, job), "the section's parts", token)
        except Refused as err:
            if is_gone(err):
                continue  # no such issue. builder_info skips it the same way
            raise
        for sub in subs:
            if sub_issue_repo(sub) != repo.lower():
                continue
            if sub["state"] == "closed" or sub["state_reason"] == "reopened":
                finished.add(sub["number"])
            if sub["number"] not in parents:
                parents.append(sub["number"])
    return list(parts.values()), finished, set(parents)


def check_part_pull(pull):
    """Refuse a part PR that GitHub gave without what section_parts decides on."""
    head = pull.get("head") if isinstance(pull, dict) else None
    ok = (isinstance(head, dict) and is_branch(head.get("ref")) and type(pull.get("number")) is int
          and "body" in pull and isinstance(pull["body"], (str, type(None))) and "merged_at" in pull
          and (pull["merged_at"] is None or isinstance(pull["merged_at"], str) and parse_time(pull["merged_at"])))
    if ok:  # GitHub gives null for a fork that was deleted
        ok = "repo" in head and (head["repo"] is None or isinstance(head["repo"], dict)
                                 and re.fullmatch(r"[^/\s]+/[^/\s]+", str(head["repo"].get("full_name"))))
    if not ok:
        raise Refused("GitHub sent a part PR that could not be read")


def sub_issue_repo(sub):
    """The repo a sub-issue is in, as owner/name. Refuses one that GitHub gave without what section_parts decides on."""
    home = re.search(r"/repos/([^/]+/[^/]+)$", str(sub.get("repository_url"))) if isinstance(sub, dict) else None
    if (not home or type(sub.get("number")) is not int or sub.get("state") not in ("open", "closed")
            or "state_reason" not in sub):
        raise Refused("GitHub sent a sub-issue that could not be read")
    return home.group(1).lower()


def check_parts_known(pr, parts):
    """Refuse when a part PR has no builder lines of its own. A claim on its job can be another builder's.

    check_builder_lines has already refused a part that has some of them but not all.
    """
    unknown = sorted(part["number"] for part in parts if not part["seats"])
    if unknown:
        raise Refused("Cannot tell who built PR %s, which PR #%d brings into main. Add the lines 'Builder seat:', "
                      "'Builder provider:' and 'Builder model:' to its description, naming who built it. Nothing was posted."
                      % (", ".join("#%d" % n for n in unknown), pr))


def builder_values(text):
    """What each builder line says, in full: {"seat": [...], "provider": [...], "model": [...]}. An empty line gives ""."""
    values = {"seat": [], "provider": [], "model": []}
    for name, value in BUILDER_LINE.findall(text):
        values[name.lower().replace("team", "seat")].append(value.strip(" \t\r\u00a0*_`"))
    return values


def builders_in(text):
    """One {"seat": ..., "provider": ..., "model": ...} for each builder a text names, or None when its lines don't group.

    Each builder's three lines stand together, in any order. That is the only way to tell whose provider and model is whose.
    """
    lines = [(name.lower().replace("team", "seat"), value.strip(" \t\r\u00a0*_`")) for name, value in BUILDER_LINE.findall(text)]
    groups = [dict(lines[i:i + 3]) for i in range(0, len(lines), 3)]
    return groups if all(len(group) == 3 for group in groups) else None


def named_in_full(text):
    """The providers that a text names with all three builder lines."""
    return set(builder["provider"].lower() for builder in builders_in(text) or [])


def builder_names(text):
    """(seats, providers, models) that a text names, in lower case.

    Every word of a seat line counts, so a second name on it is never lost. A model is given by its one id.
    check_builder_lines refuses the lines that cannot be read as they should.
    """
    values = builder_values(text)
    seats = set(word.lower() for value in values["seat"] for word in re.findall(r"[A-Za-z0-9][A-Za-z0-9-]*", value))
    provs = set(value.lower() for value in values["provider"] if value)
    return seats, provs, set(known_model(value) or value.lower() for value in values["model"] if value)


def known_model(name, providers=PROVIDERS):
    """The one id of the model that a whole line names, or "" when none of these providers has a model by that name."""
    name = (name or "").strip().lower()
    if "/" in name:
        found = re.fullmatch(r"(([a-z0-9-]+)/[\w.-]+)(?::[\w-]+)?", name)  # maker/name, and maybe a price such as :free
        return found.group(1) if found and found.group(2) in OUTSIDE_MAKERS and "openrouter" in providers else ""

    def key(text, provider):
        if provider == "claude":  # Claude's own name in front, and its mark for a long context, don't change the model
            text = re.sub(r"^claude[\s._-]+", "", re.sub(r"\s*\[1m\]$", "", text))
        return re.sub(r"[\s._-]+", "-", text)

    for provider in providers:
        for model, others in KNOWN_MODELS.get(provider, {}).items():
            if key(name, provider) in [key(known, provider) for known in (model,) + others]:
                return model
    return ""


def seat_problem(seat, provider):
    """Why this can't be the name of a seat of this provider, or "" when it can. One session must not pass for two, or for
    another company, so an AI's seat has one spelling. A person picks a name that is no AI's."""
    seat = seat or ""
    if provider not in PROVIDERS:
        return "%s is not a company this tool knows" % ((provider or "")[:60] or "none")
    if not SEAT_RE.fullmatch(seat):
        return "a seat name is lowercase letters, digits and dashes, like dot-2"
    if provider == "human":
        return "%s reads as an AI's seat, and the company is human" % seat if AI_SEAT_NAME.match(seat) else ""
    names = AI_SEATS[provider]
    if seat in names or provider != "openrouter" and re.sub(r"-(?:[2-9]|[1-9][0-9]+)$", "", seat) in names:
        return ""
    return "%s is not a seat of %s. Its seats are %s%s" % (
        seat, provider, ", ".join(names), "" if provider == "openrouter" else ", and for a second session %s-2 and up" % names[0])


def models_known(providers):
    """The models known_model accepts for these providers, for a refusal."""
    names = [model for provider in sorted(providers) for model in KNOWN_MODELS.get(provider, ())]
    names += [maker + "/<name>" for maker in OUTSIDE_MAKERS if "openrouter" in providers]
    return "%s. A new one must first be added to KNOWN_MODELS in tools/post-result/post_result.py" % ", ".join(names)


def check_builder_lines(texts, claims):
    """Refuse builder lines that don't say in full who built it. Both lists hold (where they stand, the text there).

    Every builder needs a seat, a provider and a model line in the same text, together, and a model of that provider.
    Only a claim may name a seat alone, when another text says that seat's company and model too.
    """
    known = set()
    for where, text in texts + claims:
        values = builder_values(text)
        for name, found in values.items():
            for value in found:
                if " ".join(re.findall(r"[a-z0-9]+", value.lower())) in UNFILLED or value.startswith("<"):
                    raise Refused("'Builder %s:' in %s is not filled in. Write it on the same line. Nothing was posted."
                                  % (name, where))
                if name == "provider" and value.lower() not in PROVIDERS:
                    raise Refused("'Builder provider: %s' in %s is not a company this tool knows. Change it to one of these: "
                                  "%s. Nothing was posted." % (value, where, ", ".join(PROVIDERS)))
                if name == "seat" and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]*", value):
                    raise Refused("'Builder seat: %s' in %s is not one seat's name. Give each builder three lines of its own. "
                                  "Nothing was posted." % (value, where))
        if not missing_builder_lines(text):
            known |= builder_names(text)[0]
    for where, text in texts + claims:
        missing = missing_builder_lines(text)
        seats, provs, models = builder_names(text)
        if missing and not ((where, text) in claims and not provs and not models and seats <= known):
            raise Refused("A builder in %s has no 'Builder %s:' line. Give each builder a seat, a provider and a model line "
                          "there. Nothing was posted." % (where, missing[0]))
        if missing:
            continue  # a claim that names only a seat, which another text gives in full
        builders = builders_in(text)
        if builders is None:
            raise Refused("The builder lines in %s don't show which provider and model belong to which seat. Keep each builder's "
                          "seat, provider and model line together. Nothing was posted." % where)
        for builder in builders:
            value, provider = builder["model"], builder["provider"].lower()
            wrong = seat_problem(builder["seat"].lower(), provider)
            if wrong:
                raise Refused("'Builder seat: %s' in %s does not fit 'Builder provider: %s': %s. Nothing was posted."
                              % (builder["seat"][:60], where, builder["provider"], wrong))
            if not known_model(value, (provider,)):
                raise Refused("'Builder model: %s' in %s is not a model this tool knows for %s. Write one model's full name on "
                              "the line, and nothing after it. It knows: %s. Nothing was posted."
                              % (value[:60], where, provider, models_known((provider,))))


def missing_builder_lines(text):
    """The kinds of builder line that a text has fewer of than another kind, so one of its builders lacks it."""
    values = builder_values(text)
    most = max(len(found) for found in values.values())
    return [name for name, found in values.items() if len(found) < most]


def list_files(repo, pr, token):
    files, page = [], 1
    while True:
        batch = api("GET", "/repos/%s/pulls/%d/files?per_page=100&page=%d" % (repo, pr, page), token)
        if not isinstance(batch, list) or not all(isinstance(f, dict) and f.get("filename") for f in batch):
            raise Refused("GitHub did not give the list of changed files. Try again.")
        files.extend(f["filename"] for f in batch)
        if len(batch) < 100:
            return files
        page += 1


def check_not_builder(a, token):
    if a.role not in CHECK_ROLES:
        return
    seats, _, where, _, _ = builder_info(a.repo, a.pr, token)
    if not seats and where != "human claim":
        raise Refused("Cannot tell which seat built PR #%d from the claim history of its linked job issue. "
                      "A 'Builder seat:' line in the PR body is not proof on its own. Nothing was posted." % a.pr)
    if where in BY_A_PERSON and (a.provider or "").lower() == "human":
        raise Refused("PR #%d was built by a person, and the gate cannot tell which person. "
                      "Only a bot seat may check it. Nothing was posted." % a.pr)
    if a.seat in seats:
        raise Refused("Seat %s built PR #%d (from the %s). A seat never reviews, QAs, security-checks "
                      "or compliance-checks a PR it built. Nothing was posted." % (a.seat, a.pr, where))


def lease_marker(role, sha):
    return "<!-- questing-lease role=%s sha=%s -->" % (role, sha)


def result_marker(role, sha, seat):
    return "<!-- questing-result role=%s sha=%s seat=%s -->" % (role, sha, seat)


def field(body, name):
    m = re.search(r"^%s:\s*(\S+)" % name, body, re.M)
    return m.group(1).lower() if m else None


def read_verdict(body):
    """What a result says: "pass", "fail" or "unclear". The first line with the word "verdict" decides, whatever stands in
    front of the word. A pass must be written exactly as the tool writes it, with nothing around it. A fail counts however
    it is written, like "1. **Verdict:** Failed". Anything else is unclear, and so is no such line. An unclear one blocks."""
    m = re.search(r"^.*?verdict(.*)", body, re.I | re.M)
    if m and re.match(r"[\W_]*fail", m.group(1), re.I):
        return "fail"
    return "pass" if m and re.fullmatch(r"Verdict:[ \t]*pass\s*", m.group()) else "unclear"


def whole_line(body, name):
    """All that a line says, so nothing after the first word goes unseen."""
    m = re.search(r"^%s:[ \t]*(.*)" % name, body, re.M)
    return m.group(1).strip().lower() if m else ""


def signed_wrong(body):
    """Why a lease or result is not signed by a seat of its company, or "". Both lines must hold one name and nothing else."""
    return seat_problem(whole_line(body, "Seat"), whole_line(body, "Provider"))


def result_text(body):
    """What a result says to the people who read it. A hidden comment proves nothing, so it is taken out. What follows one
    that spans lines stays on its own line. A fail is read as it is, because it blocks wherever it stands."""
    if read_verdict(body) == "fail":
        return body
    return re.sub(r"<!--.*?(-->|\Z)", lambda m: "\n" * (len(m.group().splitlines()) > 1), body, flags=re.S)


def leases_for(comments, role, sha):
    """The leases for this role on this head. One whose seat is not a seat of its company holds no place."""
    marker = lease_marker(role, sha)
    found = []
    for c in comments:
        body = c.get("body") or ""
        if marker in body and not signed_wrong(body):
            found.append({"id": c["id"], "seat": field(body, "Seat"), "provider": field(body, "Provider"),
                          "at": c.get("created_at")})
    return found


def last_update(lease, comments):
    """When the lease's seat last kept it alive, or None if the lease has no readable time.
    An update is a later trusted comment on the PR whose first line starts with [<seat>]. It counts only within
    LEASE_MINUTES of the lease or of the last update that counted, so a late note never brings a dead lease back."""
    last = parse_time(lease["at"])
    if last is None or not lease["seat"]:
        return last
    tag = "[%s]" % lease["seat"]
    times = [parse_time(c.get("created_at")) for c in comments if (c.get("body") or "").lstrip().lower().startswith(tag)]
    for at in sorted(t for t in times if t and t > last):
        if at - last > LEASE_LIFE:
            break
        last = at
    return last


def live_leases(comments, role, sha):
    """Leases that are not dead. A lease dies after LEASE_MINUTES with no update from its seat, and stays dead."""
    now = datetime.now(timezone.utc)
    updated = [(lease, last_update(lease, comments)) for lease in leases_for(comments, role, sha)]
    return [lease for lease, last in updated if last is None or now - last <= LEASE_LIFE]


def parse_time(value):
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def outside_model(seat, model):
    """True when an OpenRouter seat is honest: named after the maker of its model, and that maker is an outside one."""
    m = re.match(r"([a-z0-9-]+)/[^/\s]+$", model or "")
    return bool(m) and m.group(1) in OUTSIDE_MAKERS and seat == "openrouter-" + m.group(1)


def not_top_model(provider, model):
    """Why a final pass by this model does not count. Empty when it is one of its provider's top models."""
    allowed = FINAL_MODELS.get(provider, ())
    if model in allowed:
        return ""
    return "a final pass needs a top model named in full (for %s: %s), and it names %s" % (
        provider, " or ".join(allowed) or "none", model[:60] or "none")


def left_out(role, body):
    """The lines a final probe pass, a plan-check pass or a phone-check pass did not fill in. Empty for every other
    result: a fail blocks whatever it says."""
    body = result_text(body)
    lines = {"plan-check": PLAN_LINES, "phone-check": PHONE_LINES,
             "probe": PROBE_LINES if whole_line(body, "Final") == "yes" else ()}.get(role, ())
    if read_verdict(body) != "pass":
        return []
    return [name for name in lines if not filled_in(name, body)]


def filled_in(name, body):
    """True when the body answers this line."""
    # A bullet, a number, a heading, bold or code marks are fine. The answer must be on the same line, or an empty line
    # would borrow the next one.
    label = r"[ \t>*_`#+-]*(?:\d+[.)][ \t*_`]*)?%s[ \t*_`]*:(.*)" % name
    seen = [m.group(1) for m in (re.match(label, line, re.I) for line in body.splitlines()) if m]
    if name in PLAN_LINES:
        return any(PLAN_LINK.search(answer) for answer in seen)
    # An example like <what you ran> on its own is not an answer.
    said = ["" if re.fullmatch(r"[\W_]*<(?=[^<>]*[^\W_])[^<>]*>[\W_]*", answer) else re.sub(r"[\W_]+", " ", answer).strip().lower()
            for answer in seen]
    return any(answer not in UNFILLED or (name, answer) == ("Not tested", "nothing") for answer in said)


def model_line(body):
    return whole_line(body, "Model")


UNCLEAR = "it says neither pass nor fail"


def result_prefix(role, sha):
    return "<!-- questing-result role=%s sha=%s seat=" % (role, sha)


def why_incomplete(role, body):
    """Why this pass counts for nothing as it was posted. Empty when it is complete, and for a fail, which always blocks."""
    body = result_text(body)
    if read_verdict(body) == "unclear":
        return UNCLEAR
    if role in FINAL_ROLES and read_verdict(body) == "pass" and whole_line(body, "Final") != "yes":
        return "it is not marked final"
    if role in FINAL_ROLES and read_verdict(body) == "pass":
        weak = not_top_model(field(body, "Provider"), model_line(body))
        if weak:
            return weak
    if role in CHECK_ROLES and read_verdict(body) == "pass" and not known_model(model_line(body), (field(body, "Provider"),)):
        return "it names no model this tool knows for %s: %s" % (field(body, "Provider"), model_line(body)[:60] or "none")
    wrong = signed_wrong(body) if read_verdict(body) == "pass" else ""
    if wrong:
        return wrong
    missing = left_out(role, body)
    return "it leaves out: " + ", ".join(missing) if missing else ""


def incomplete_passes(comments, role, sha):
    """(seat, why) for each pass on this head that does not count, because of how it was posted."""
    bodies = [c.get("body") or "" for c in comments]
    return [(field(body, "Seat"), why_incomplete(role, body)) for body in bodies
            if result_prefix(role, sha) in body and why_incomplete(role, body)]


def results_for(comments, role, sha):
    prefix = result_prefix(role, sha)
    found = []
    for c in comments:
        body = c.get("body") or ""
        if prefix in body:
            body = result_text(body)
            if (field(body, "Provider") == "openrouter" and read_verdict(body) == "pass"
                    and not outside_model(field(body, "Seat"), field(body, "Model"))):
                continue  # a pass that does not prove who made the model counts for nothing
            if why_incomplete(role, body):
                continue  # nor does a pass that is not final, or hides or leaves out a line. It holds no place, and its seat may post again
            found.append({"id": c["id"], "from": c.get("carried_from"),  # the older commit it was posted on, if any
                          "account": (c.get("user") or {}).get("login"),  # who posted it
                          "seat": field(body, "Seat"), "provider": field(body, "Provider"), "verdict": read_verdict(body),
                          "model": known_model(model_line(body), (field(body, "Provider"),)) or field(body, "Model"),
                          "alone": filled_in(ALONE_LINE, body),
                          "final": whole_line(body, "Final") == "yes"})
    return found


class NoHistory(Exception):
    """The history or a diff could not be read in full. The message says why."""


def trusted_path(path):
    """The real place of this computer's list of who to trust, or None when somebody else could change it or swap it for
    another one. Every step on the way counts, through each link too: it belongs to root or to this user, nobody else may
    write there, and it is not in a repo, because then it came along with that repo. In a shared folder like /tmp others can
    add things but not swap ours, so that is fine on the way. Git gets the real place, so it opens what was looked at."""
    if not os.path.isabs(path):
        return None
    try:
        if not hasattr(os, "geteuid"):  # Windows has no owner or mode to look at
            here = place = os.path.realpath(path, strict=True)
            while os.path.dirname(here) != here:
                here = os.path.dirname(here)
                if os.path.lexists(os.path.join(here, ".git")):
                    return None
            return place
        here, left, links = os.sep, path.split(os.sep), 0
        while True:
            left = [name for name in left if name not in ("", os.curdir)]
            about = os.lstat(here)
            on_the_way = left and about.st_mode & stat.S_ISVTX  # only its owner can swap a thing in a shared folder
            if about.st_uid not in (0, os.geteuid()):
                return None
            if stat.S_ISLNK(about.st_mode):
                links += 1
                if links > MAX_LINKS:
                    return None
                target = os.readlink(here)
                here, left = os.sep if os.path.isabs(target) else os.path.dirname(here), target.split(os.sep) + left
                continue
            if (about.st_mode & 0o022 and not on_the_way) or os.path.lexists(os.path.join(here, ".git")):
                return None
            if not left:
                return here
            here = os.path.normpath(os.path.join(here, left.pop(0)))  # no link is left in it, so ".." is safe
    except (OSError, ValueError):
        return None


def trust_settings(folder):
    """Who this computer's git trusts, from the settings its owner made for everybody on it. Settings of a user, a repo or
    the environment don't count, and nothing else in the file is used: not a login, not another address for GitHub, and
    not a certificate check that is turned off."""
    env = {name: os.environ[name] for name in GIT_NEEDS + ("PROGRAMDATA",) if name in os.environ}
    env["HOME"] = folder
    found = []
    for name in TRUST_SETTINGS:
        is_path = name != "http.sslBackend"
        ran = subprocess.run(["git", "--git-dir", folder, "config", "--system"] + ["--type=path"] * is_path
                             + ["--get-urlmatch", name, "https://github.com"],
                             cwd=folder, env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=GIT_SECONDS)
        value = os.fsdecode(ran.stdout).rstrip("\n")
        value = trusted_path(value) if is_path else value if value.lower() in TLS_BACKENDS else None
        if ran.returncode == 0 and value:
            found.append("%s=%s" % (name, value))
    return found


def plain_git(folder, *args, fetching=False):
    """Run git with this throwaway folder as its copy and its home, and with no login and no settings of this computer."""
    # The history is public, so git needs no login. Its home is the throwaway folder, which holds no saved login.
    # Leaving HOME out isn't enough: git's download part then looks up the real home itself and reads its .netrc.
    needs = GIT_NEEDS + (FETCH_NEEDS if fetching else ())
    env = {name: os.environ[name] for name in needs if name in os.environ}
    for name in FETCH_NEEDS:
        if "@" in env.get(name, ""):  # a proxy address with a login in it
            del env[name]
    trust = {name: trusted_path(os.environ.get(name, "")) for name in TRUST_NEEDS if fetching}
    env.update((name, path) for name, path in trust.items() if path)
    # Settings on this computer must not change a merge, a diff or where the history comes from.
    env.update(HOME=folder, GIT_TERMINAL_PROMPT="0", LC_ALL="C", GIT_CONFIG_NOSYSTEM="1",
               GIT_CONFIG_GLOBAL=os.devnull, GIT_ATTR_NOSYSTEM="1")
    settings = ["core.attributesFile=" + os.devnull] + (trust_settings(folder) if fetching else [])
    chosen = [part for setting in settings for part in ("-c", setting)]
    return subprocess.run(["git"] + chosen + ["--git-dir", folder] + list(args), env=env, stdin=subprocess.DEVNULL,
                          capture_output=True, timeout=GIT_SECONDS)


class History:
    """A PR's commits and main's, in a throwaway copy with no working files. GitHub's API can't show whether a merge
    commit holds a change of its own, so this asks git. The copy needs no login, and git older than 2.38 can't do it."""

    def __init__(self, repo, head):
        self.head, self.folder = head, tempfile.TemporaryDirectory()
        try:
            self.git("init", "--quiet", "--bare", "--template=", self.folder.name)
            self.fetch(HISTORY_URL % repo)
            rows = [row.split() for row in self.git("rev-list", "--parents", head, "refs/heads/main").decode().splitlines()]
            self.parents = {row[0]: row[1:] for row in rows}
            commit = self.git("rev-parse", "--verify", "refs/heads/main^{commit}").decode().strip()
            self.main_line = []  # main's own commits, newest first, without what a merge into main brought along
            while commit:
                self.main_line.append(commit)
                commit = (self.parents[commit] or [None])[0]
        except BaseException:
            self.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        self.folder.cleanup()

    def git(self, *args, answers=(0,), fetching=False):
        """What git printed. With more than one possible answer: (exit code, what it printed)."""
        try:
            ran = plain_git(self.folder.name, *args, fetching=fetching)
        except (OSError, subprocess.SubprocessError) as err:
            raise NoHistory("git could not run (%s)" % type(err).__name__) from err
        if ran.returncode not in answers:
            # What git said is not passed on, because it can hold a login.
            raise NoHistory("git %s failed with code %d" % (args[0], ran.returncode))
        return ran.stdout if answers == (0,) else (ran.returncode, ran.stdout)

    def fetch(self, url):
        for left in reversed(range(FETCH_TRIES)):
            try:
                self.git("fetch", "--quiet", "--no-tags", "--no-recurse-submodules", url, self.head + ":refs/pr/head",
                         "+refs/heads/main:refs/heads/main", fetching=True)
                return
            except NoHistory:
                if not left:
                    raise
                time.sleep(FETCH_WAIT)

    def reach(self, commit):
        """The commit and everything before it."""
        seen, todo = set(), [commit]
        while todo:
            commit = todo.pop()
            if commit not in seen:
                seen.add(commit)
                todo.extend(self.parents[commit])
        return seen

    def own_diff(self, commit):
        """What the PR changes at this commit, against the newest main it holds. Line numbers and file ids are left out,
        because main moves those by itself. The lines around each change stay in."""
        before = self.reach(commit)
        base = next((c for c in self.main_line if c in before), None)
        if not base:
            raise NoHistory("%s shares no history with main" % commit[:8])
        diff = self.git("diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--binary", "--full-index",
                        "--unified=3", "--ignore-submodules=none", base, commit)
        return re.sub(rb"^(?:index [0-9a-f]+\.\.[0-9a-f]+|@@ .*)", lambda m: m.group()[:2], diff, flags=re.M)

    def since(self, old):
        """(which results of the old commit still count: "all", "fails" or "none", and why not all)"""
        if old not in self.reach(self.head):
            return "none", "the branch was rewritten, so this head is not built on that commit"
        before, new, todo = self.reach(old), set(), [self.head]
        while todo:  # back to the old commit, or to one of main's own. Anything else on the way came in since
            commit = todo.pop()
            if commit in before or commit in new or commit in self.main_line:
                continue
            if len(self.parents[commit]) != 2:
                return "none", "%s is a new commit" % commit[:8]
            new.add(commit)
            todo.extend(self.parents[commit])
        for commit in sorted(new):
            conflict, tree = self.git("merge-tree", "--write-tree", "--no-messages", *self.parents[commit], answers=(0, 1))
            if conflict:
                return "fails", "bringing main in with %s had a conflict that was fixed by hand" % commit[:8]
            if tree.split()[0] != self.git("rev-parse", "--verify", commit + "^{tree}").strip():
                return "fails", "the merge commit %s holds a change of its own" % commit[:8]
        if self.own_diff(old) != self.own_diff(self.head):
            return "fails", "this PR's own changes are not the same since main came in"
        return "all", ""


def judge_older(repo, head, older, token):
    """For each older commit that has results: (what still counts on this head, why). "unknown" when nobody can tell."""
    commit = api("GET", "/repos/%s/commits/%s" % (repo, head), token)
    if not isinstance(commit, dict) or not isinstance(commit.get("parents"), list):
        raise Refused("GitHub did not show the newest commit of this PR. Try again.")
    if len(commit["parents"]) != 2:
        return {old: ("none", "the newest commit, %s, is not a merge of main" % head[:8]) for old in older}
    try:
        with History(repo, head) as history:
            answers = {}
            for old in older:
                try:
                    answers[old] = history.since(old)
                except NoHistory as err:
                    answers[old] = "unknown", str(err)
            return answers
    except NoHistory as err:
        return {old: ("unknown", str(err)) for old in older}


def read_comments(repo, pr, sha, token, known=None):
    """(the PR's comments, what could not be told). Bringing main into a PR doesn't reset its reviews (Skyy, Dec 28, 2026),
    so a check result from an older commit reads as one on this head when only clean merges of main came since and the PR's
    own changes are the same. A fail stays through any merge of main. Leases, asks, benchmark proofs and GitHub's own checks
    never move. known: answers from an earlier read of the same head, so a second read needs no second look."""
    comments = list_comments(repo, pr, token)
    known = {} if known is None else known
    results = []  # (older commit, "critic pass by dot", is it a fail)
    for c in comments:
        body = c.get("body") or ""
        verdict = read_verdict(result_text(body))
        results += [(old, "%s %s by %s" % (role, verdict, field(body, "Seat")), verdict in ("fail", "unclear"))
                    for _, role, old in RESULT_MARK.findall(body) if role in CHECK_ROLES and old != sha]
    older = list(dict.fromkeys(old for old, _, _ in results))
    new = [old for old in older if old not in known]
    if new:
        known.update(judge_older(repo, sha, new, token))

    def still_counts(old, fail):
        return known[old][0] == "all" or (known[old][0] == "fails" and fail)

    def moved(c):
        body = c.get("body") or ""
        fail, came_from = read_verdict(result_text(body)) in ("fail", "unclear"), []

        def mark(m):
            start, role, old = m.groups()
            if role not in CHECK_ROLES or old == sha or not still_counts(old, fail):
                return m.group()
            came_from.append(old)
            return start + sha
        body = RESULT_MARK.sub(mark, body)
        return dict(c, body=body, carried_from=came_from[0]) if came_from else c

    unsure = []
    for old in older if new else ():
        answer, why = known[old]
        here = [(who, fail) for commit, who, fail in results if commit == old]
        kept = ", ".join(dict.fromkeys(who for who, fail in here if still_counts(old, fail)))
        lost = ", ".join(dict.fromkeys(who for who, fail in here if not still_counts(old, fail)))
        if kept and answer == "all":
            print("From %s, still counts: %s. Only main came in since, and this PR's own changes are the same." % (old[:8], kept))
        elif kept:
            print("From %s, still blocks: %s. Bringing main in can't clear a fail. Push the fix as its own commit." % (old[:8], kept))
        if lost:
            print("From %s, does not count here: %s. Why: %s." % (old[:8], lost, why))
        if answer == "unknown":
            unsure.append(("could not tell whether the reviews of %s still count (%s)" % (old[:8], why), any(f for _, f in here)))
    return [moved(c) for c in comments], unsure


def settled(look, known):
    """What look() finds, with nothing slow after its first read. Looking up old reviews can take minutes, and the PR can be
    paused, pushed to or taken in that time. So whenever a look had to do that, everything is read once more, a refusal too.
    So look() must read all that the decision needs, and take nothing that was read before it. known: the dict that look()
    hands to read_comments."""
    while True:
        before = len(known)
        try:
            found = look()
        except Refused:
            if len(known) == before:
                raise
            continue
        if len(known) == before:
            return found


def build_lease(role, sha, seat, provider, pr, risky, model=None, proof=None):
    lines = [
        lease_marker(role, sha),
        "### Lease: %s on PR #%d" % (role, pr),
        "Role: %s" % role,
        "Head: %s" % sha,
        "Seat: %s" % seat,
        "Provider: %s" % provider,
    ]
    if model:
        lines.append("Model: %s" % model)
    if proof:
        lines.append("Proof: %s" % proof)
    lines += [
        "Taken: %s" % utc_now(),
        "",
    ]
    if risky and role in CHECK_ROLES and role not in SINGLE_ROLES:
        lines.append("This seat is one of the two checkers for this risky PR on this exact head. "
                     "A third seat skips this role.")
    else:
        lines.append("This seat is doing the %s job on this exact head. Other seats skip it while the lease is live." % role)
    return "\n".join(lines)


def build_result(role, sha, seat, provider, verdict, notes, pr, model=None, final=False):
    lines = [
        result_marker(role, sha, seat),
        "### Result: %s on PR #%d" % (role, pr),
        "Role: %s" % role,
        "Verdict: %s" % verdict,
        "Head: %s" % sha,
        "Seat: %s" % seat,
        "Provider: %s" % provider,
        "Model: %s" % (model or "not named"),
        "Final: %s" % ("yes" if final else "no"),
        "Posted: %s" % utc_now(),
    ]
    if notes.strip():
        lines += ["", notes.strip().replace("<!--", "&lt;!--")]
    return "\n".join(lines)


def post_comment(repo, pr, token, body):
    created = api("POST", "/repos/%s/issues/%d/comments" % (repo, pr), token, {"body": body})
    number = created.get("id") if isinstance(created, dict) else None
    if type(number) is not int or number < 1:
        raise Uncertain("GitHub's answer to the comment could not be read")
    return number


def slots(a, risky):
    return 2 if (risky and a.role in CHECK_ROLES and a.role not in SINGLE_ROLES) else 1


def pause_all_issues(repo, token):
    """Return open issue/PR numbers carrying the pause-all kill-switch label."""
    try:
        items = api("GET", "/repos/%s/issues?labels=pause-all&state=open&per_page=5" % repo, token)
    except Refused as err:
        raise Refused("Could not check the pause-all kill switch (%s). Refusing until it can be checked." % err)
    if not isinstance(items, list) or not all(isinstance(i, dict) and type(i.get("number")) is int for i in items):
        raise Refused("GitHub's answer about the pause-all kill switch could not be read. Refusing until it can be checked.")
    return [i["number"] for i in items]


def check_pause_all(repo, token):
    nums = pause_all_issues(repo, token)
    if nums:
        refs = ", ".join("#%s" % n for n in nums)
        raise Refused("Kill switch active: pause-all is set on %s. No seat claims, pushes, or merges until Skyy removes it." % refs)


def unchecked_companies(passes, builders):
    """The companies whose work no passing reviewer from another company, or person, has checked.

    One company built it all: that takes one reviewer from outside it. Several companies built parts: together the
    reviewers must cover every part, so a fresh GPT seat covers what Claude built, and a fresh Claude seat what GPT built.
    Two reviewers from the same company never cover that company's own part.
    """
    reviewers = {r["provider"] for r in passes if r["provider"] in PROVIDERS}
    return sorted(b for b in builders if not any(r == "human" or r != b for r in reviewers))


def places(seats):
    """How many of a role's places these seats fill. All OpenRouter seats share one: they are the backup, not a pair."""
    return len({"openrouter" if seat.startswith("openrouter-") else seat for seat in seats})


def on_builders_model(role, provider, model, builders, risky):
    """True when this check runs on a model that built the PR, so it needs a reason to count.

    On a risky PR that several companies built, a checker is there for what the others built, and unchecked_companies sees
    to it that someone else covers its own company's part. The single checks have no second checker, so they get no such pass.
    Only proven builders count here. A caller that has read no claims or parts goes by the providers it has.
    """
    _, provs, _, _, models = builders
    if risky and role not in SINGLE_ROLES and getattr(builders, "proven", provs) - {provider}:
        return False
    return model in models


def why_not_counted(role, result, builders, risky):
    """Why this pass counts for nothing: "seat", "person" or "model". Empty when it counts, and for a fail, which always
    blocks. Posting, places and the gate all ask here, so a pass the gate ignores never fills the place of a real one."""
    seats, _, where, _, _ = builders
    if result["verdict"] != "pass":
        return ""
    if result["seat"] in seats:
        return "seat"
    if where in BY_A_PERSON and result["provider"] == "human":
        return "person"
    # Only when no other company can do it may a company check its own model's work, on its top model (Skyy, Dec 27, 2026).
    if (on_builders_model(role, result["provider"], result["model"], builders, risky)
            and not (result["alone"] and result["model"] in FINAL_MODELS.get(result["provider"], ()))):
        return "model"
    return ""


def check_model(a, builders, risky):
    """Refuse a check by a model the gate would not count: one it doesn't know, or the one that built the PR.

    A fail counts from any model, so it always posts once the seat holds the lease. A final lease into main always
    needs --model (check_confirmed_model). Any other check's lease can be taken without it.
    """
    _, _, where, _, models = builders
    if a.role not in CHECK_ROLES or getattr(a, "verdict", None) == "fail":  # a lease has no verdict
        return
    model = known_model(a.model, (a.provider,))
    if not model:
        raise Refused("%s is not a model this tool knows for %s. Name the model that really did the check, in full, and "
                      "nothing after it. It knows: %s. Nothing was posted."
                      % (a.model[:60], a.provider, models_known((a.provider,))))
    if not models and where != "human claim":
        raise Refused("Cannot tell which model built PR #%d. Add 'Builder model: <model>' to the PR body. "
                      "Nothing was posted." % a.pr)
    if on_builders_model(a.role, a.provider, model, builders, risky) and model not in FINAL_MODELS.get(a.provider, ()):
        raise Refused("Model %s built PR #%d. The %s must use a different model. Nothing was posted."
                      % (model, a.pr, a.role))


def check_top_model(a):
    """Refuse a final check by a model that is not on the list, where the gate would not count its pass."""
    weak = not_top_model(a.provider, a.model) if a.role in FINAL_ROLES else ""
    if weak:
        raise Refused("For this %s, %s. Name the model that really did the check. If it was not a top model, the check "
                      "must be done again on one. Nothing was posted." % (a.role, weak))


def check_confirmed_model(a):
    """Refuse a final review lease when the seat's model is not confirmed, before any review work starts."""
    if a.role not in FINAL_ROLES:
        return
    if not a.model:
        raise Refused("A final %s lease needs --model, so an unconfirmed model is refused before the review. "
                      "Nothing was posted." % a.role)
    proof = (getattr(a, "proof", None) or "").strip().lower()
    if proof not in ("own", "setting"):
        raise Refused("A final %s lease needs --proof own (this run's record) or --proof setting (the owner's "
                      "setting). Nothing was posted." % a.role)
    if proof == "setting":
        allowed = SETTING_PROOF.get(a.provider)
        if a.model != allowed:
            raise Refused("The owner's setting counts as proof only for GPT (%s) and Grok (%s). This %s lease "
                          "names %s. Nothing was posted."
                          % (SETTING_PROOF["gpt"], SETTING_PROOF["grok"], a.provider, a.model))


def review_slots(a, comments, builders, risky, posting=False):
    """Return competing leases and capacity for this role on this exact tip."""
    providers = builders[1]
    leases = sorted(live_leases(comments, a.role, a.sha), key=lambda l: l["id"])
    limit = slots(a, risky)
    done = results_for(comments, a.role, a.sha)
    counted = [r for r in done if not why_not_counted(a.role, r, builders, risky)]
    finished = {r["seat"] for r in counted if r["seat"]}
    if a.role in CHECK_ROLES:  # a seat whose pass does not count is done here, so its lease holds no place
        spent = {r["seat"] for r in done} - finished
        if a.seat in spent:
            raise Refused("Seat %s already posted a %s result on %s, and it does not count. Another seat must do this "
                          "check. Nothing was posted." % (a.seat, a.role, a.sha[:8]))
        leases = [l for l in leases if l["seat"] not in spent]
    if not posting and not (risky and a.role in GATE_ROLES):
        return leases, limit
    for r in done:
        if r["seat"] == a.seat:
            raise Refused("Seat %s already posted a %s result (%s) on %s. Nothing was posted."
                          % (a.seat, a.role, r["verdict"],
                             "%s, and it still counts" % r["from"][:8] if r["from"] else a.sha[:8]))
    if a.role not in CHECK_ROLES:
        return leases, limit

    full = "This tip already has %d %s result(s) on %s. Nothing was posted." % (limit, a.role, a.sha[:8])
    if not risky or a.role not in GATE_ROLES:
        if posting and len(finished) >= limit:
            raise Refused(full)
        return leases, limit

    if a.provider == "openrouter":  # the backup fills one of the two places. The other is a native seat or a person.
        ahead = leases[:next((i for i, l in enumerate(leases) if l["seat"] == a.seat), len(leases))]
        if any((r["seat"] or "").startswith("openrouter-") for r in counted + ahead):
            raise Refused("An OpenRouter seat already has %s on %s. The other checker must be a native seat or a person. "
                          "Nothing was posted." % (a.role, a.sha[:8]))

    # Completed reviews occupy result slots, never compete again as live leases.
    active = [l for l in leases if l["seat"] not in finished]
    if any(r["verdict"] == "fail" for r in counted):
        if all(r["from"] for r in counted if r["verdict"] == "fail"):
            raise Refused("A failed %s check from before main came in still blocks this tip. Bringing main in can't clear it. "
                          "Push the fix as its own commit, then review that head." % a.role)
        raise Refused("A failed %s check blocks this tip. Review the fix on a new head." % a.role)
    if places(finished) < limit:
        return active, limit - places(finished)

    # A third review is only useful if it covers a company's work that nobody outside it has checked yet.
    passes = [r for r in counted if r["verdict"] == "pass" and r["seat"]]
    left = unchecked_companies(passes, providers)
    if not left:
        raise Refused(full)
    if unchecked_companies([{"provider": a.provider}], left):
        raise Refused("This role needs a checker from another company than %s, or a human." % " and ".join(left))
    return active, 1


def places_for(a, comments, builders, risky, into_main):
    """review_slots, for a seat that wants a lease. Where one result fills the only place, it does so after its lease is
    over too. Bringing main in ends every lease."""
    one_place = into_main and a.role in CHECK_ROLES and not (risky and a.role in GATE_ROLES)
    return review_slots(a, comments, builders, risky, posting=one_place)


# What `git ls-remote <repo> refs/heads/main` prints. A branch whose name ends the same way gets a line of its own.
MAIN_IS = re.compile(rb"(?:%(line)s\S+/refs/heads/main\n)*%(line)srefs/heads/main\n(?:%(line)s\S+/refs/heads/main\n)*"
                     % {b"line": rb"(?:[0-9a-f]{40}|[0-9a-f]{64})\t"})


def check_git_trust(repo):
    """Returns when git can reach GitHub. Raises NoTrust when git finds twice that it can't trust GitHub's certificate, and
    Unfinished on trouble that says nothing about this computer, like GitHub being down. What git said is never shown or
    passed on, because it can hold a login."""
    for left in reversed(range(FETCH_TRIES)):
        try:
            with tempfile.TemporaryDirectory() as folder:
                ran = plain_git(folder, "ls-remote", HISTORY_URL % repo, "refs/heads/main", fetching=True)
        except (OSError, subprocess.SubprocessError) as err:
            raise Unfinished("git could not run (%s)" % type(err).__name__)
        if ran.returncode == 0 and MAIN_IS.fullmatch(ran.stdout):
            return
        # Only git's own last word counts, without the address in it, which can hold any word.
        said = re.search(r"^fatal: unable to access '[^']*': (.*)", ran.stderr.decode("utf-8", "replace"), re.M | re.S)
        if not said or not UNTRUSTED.search(said.group(1)):
            raise Unfinished("git got no answer it could use")
        if left:
            time.sleep(FETCH_WAIT)
    raise NoTrust("git")


def base_seat(seat):
    """dot-2 is a second session of seat dot."""
    return re.sub(r"-\d+$", "", seat or "")


# An ask as wake.py writes it. Its first line and its hidden last line have to say the same.
ASK_LINE = re.compile(r"\[wake (\S+)\] Please review PR #(\d+) as seat (\S+), provider (\S+), for the (.+?) roles?, marked "
                      r"final\. Head ([0-9a-f]{40})\. Round \d+\.(?!\S)")
ASK_MARK = re.compile(r"<!-- questing-wake seat=(\S+) sha=(\S+) -->")
# The last part of the line that says a seat has no secure connection. It answers this one ask, and no other.
NO_CONNECTION = re.compile(r"\[(\S+)\] .*<!-- questing-no-connection seat=(\S+) sha=([0-9a-f]{40}) ask=(\d+) -->\s*"
                           r"(?:\n---\s*\n_Generated by [^\n]*\s*)?")  # Claude's cloud adds this footer to what it posts


def asked_roles(comment, seat, sha, pr=None):
    """The roles that this comment asks this seat to check on this head, when it is a whole ask from wake.py. Otherwise
    none. A copy that names another PR, seat or head asks for nothing here. wake.py reads asks with this too."""
    body = comment.get("body") or ""
    line = ASK_LINE.match(body)
    if not line or ASK_MARK.findall(body) != [(seat, sha)]:
        return []
    to, number, sign_as, provider, roles, head = line.groups()
    here = {str(n) for n in (pr, (comment.get("issue_url") or "").rsplit("/", 1)[-1]) if n}
    roles = re.split(r", | and ", roles)
    good = (to == seat and base_seat(sign_as) == seat and seat in AI_SEATS.get(provider, ()) and head == sha
            and here <= {number} and set(roles) <= set(CHECK_ROLES))
    return roles if good else []


def answers_ask(comment, seat, sha, ask_id):
    """Whether this comment is the seat's line that it has no secure connection, for this one ask."""
    line = NO_CONNECTION.fullmatch(comment.get("body") or "")
    return bool(line) and base_seat(line.group(1)) == seat and line.groups()[1:] == (seat, sha, str(ask_id))


def claim_answer(a, ask_id, token):
    """The id of this session's claim to answer the ask, or None when another session has it. The claim is a reaction on
    the ask. GitHub takes the same reaction from one login only once, and says 201 to the one session that made it. All
    sessions of a seat use one login. A claim that led to no answer in CLAIM_MINUTES is given up, by GitHub's clock,
    because a wrong clock here can be the very reason that the certificate isn't trusted."""
    path = "/repos/%s/issues/comments/%d/reactions" % (a.repo, ask_id)
    for again in (False, True):
        status, held, now = api_answer("POST", path, token, {"content": "confused"})
        if (status not in (200, 201) or not isinstance(held, dict) or type(held.get("id")) is not int
                or held.get("content") != "confused"):
            raise Refused("GitHub's answer to the claim on the ask could not be read. The line was not posted.")
        if status == 201:
            return held["id"]
        made = parse_time(held.get("created_at"))
        if again or not made or not now or now - made < timedelta(minutes=CLAIM_MINUTES):
            return None
        try:
            api("DELETE", "%s/%d" % (path, held["id"]), token)
        except Refused as err:
            if err.status == 404:  # another session gave it up first, and claims it now
                return None
            raise


def hand_on(a, roles, token, known=None):
    """Say on the PR that this seat can't check it. wake.py reads that line as a no to the ask it names, and names the next
    seat right away. All sessions of a seat give one line to each ask, whatever roles it names. Without an ask there is
    nobody to tell. True when every ask for these roles has its line or needs none. known: see read_comments."""
    seat, done, known = base_seat(a.seat), True, {} if known is None else known

    def newest_ask(role, comments):
        return max((c["id"] for c in comments if role in asked_roles(c, seat, a.sha, a.pr)), default=None)

    def open_ask(role):
        """The newest ask for this role, when this seat may say no to it and it still waits for somebody. Only reads."""
        return settled(lambda: look_for_ask(role), known)

    def look_for_ask(role):
        mine = argparse.Namespace(**dict(vars(a), role=role))
        check_not_builder(mine, token)
        builders = builder_info(a.repo, a.pr, token, fail_closed=True)
        into_main = base_ref(a.repo, a.pr, token) == "main"
        risky = bool(builders[3]) and into_main
        comments = (read_comments(a.repo, a.pr, a.sha, token, known)[0] if into_main
                    else list_comments(a.repo, a.pr, token))
        ask_id = newest_ask(role, comments)
        working = live_leases(comments, role, a.sha) + results_for(comments, role, a.sha)
        if (not ask_id or any(base_seat(each["seat"]) == seat for each in working)
                or any(answers_ask(c, seat, a.sha, ask_id) for c in comments)):
            return None
        try:
            held, places = places_for(mine, comments, builders, risky, into_main)
        except Refused:  # others did this check, or a fail already blocks this head
            return None
        check_head(a.repo, a.pr, a.sha, token)
        check_pause_all(a.repo, token)
        return ask_id if len(held) < places else None

    asked = list_comments(a.repo, a.pr, token)
    for role in roles:
        ask_id = newest_ask(role, asked) and open_ask(role)
        if not ask_id:
            continue
        claim, started = claim_answer(a, ask_id, token), time.monotonic()
        if not claim:
            done = False
            continue
        keep = False
        try:
            # Everything is read again, because from here on nobody else can post the line.
            still_open = open_ask(role) == ask_id
            if time.monotonic() - started > CLAIM_MINUTES * 60 / 2:  # soon another session may give this claim up
                raise Refused("GitHub was too slow. Nothing was posted.")
            if still_open:
                keep = True  # also when no answer comes back, because then the line may be there after all
                try:
                    post_comment(a.repo, a.pr, token,
                                 "[%s] I can't check this PR now: git on my computer doesn't trust the connection to GitHub. "
                                 "I took no lease, so the next seat should take it. <!-- questing-no-connection seat=%s sha=%s "
                                 "ask=%d -->" % (a.seat, seat, a.sha, ask_id))
                except Refused as err:  # it may be there, unless GitHub said no
                    keep = not 400 <= (err.status or 0) < 500
                    raise
        finally:
            if not keep:
                try:
                    api("DELETE", "/repos/%s/issues/comments/%d/reactions/%d" % (a.repo, ask_id, claim), token)
                except (Refused, OSError, http.client.HTTPException):
                    pass  # it runs out by itself
    return done


def tell_the_pr(a, roles, token, known=None):
    """hand_on, for a seat that must hear that it is out whatever happens to the line on the PR."""
    try:
        if not hand_on(a, roles, token, known):
            print("Another session of this seat is posting the line about this on the PR.", file=sys.stderr)
    except Uncertain as err:
        print("The line about this may be on the PR or not: %s" % err, file=sys.stderr)
    except Exception as err:  # a new head, a pause, or any answer that can't be read
        print("The line about this could not be posted on the PR: %s" % err, file=sys.stderr)


def do_network(a, token):
    """The same check without a lease, for the start of a heartbeat. With a PR it can also answer the asks there, which
    leaves a seat that has to stop without a lease it did not want."""
    try:
        check_git_trust(a.repo)
    except NoTrust:
        if a.pr is not None and a.dry_run:
            print("Dry run. Nothing was posted on the PR.")
        elif a.pr is not None:
            tell_the_pr(a, CHECK_ROLES, token)
        raise
    try:
        answer = api("GET", "/repos/%s" % a.repo, token)
    except NoTrust:
        raise
    except (Refused, OSError, http.client.HTTPException) as err:
        status = getattr(err, "status", None)
        raise Unfinished("GitHub's API answered %s%s" % (status, getattr(err, "note", "")) if status
                         else "GitHub's API can't be reached")
    if not isinstance(answer, dict) or str(answer.get("full_name")).lower() != a.repo.lower():
        raise Unfinished("GitHub's API did not answer with this repo")
    print("The connection to GitHub works. Go on as usual.")
    return 0


def do_lease(a, token):
    # First, because it can take minutes. Everything below is then read after it, so a new head or lease is seen.
    broken = None
    if not a.dry_run:
        try:
            check_git_trust(a.repo)
        except NoTrust as err:
            broken = err
    known = {}
    held, builders, risky, into_main = settled(lambda: look_for_place(a, token, known), known)
    if held:
        if broken:
            raise broken
        print("Seat %s already holds a %s lease on %s. Nothing new was posted." % (a.seat, a.role, a.sha[:8]))
        return 0
    body = build_lease(a.role, a.sha, a.seat, a.provider, a.pr, risky, a.model, getattr(a, "proof", None))
    if a.dry_run:
        print(body)
        print("\nDry run. Nothing was posted.")
        return 0
    if broken:
        tell_the_pr(a, (a.role,), token, known)
        raise broken
    check_head(a.repo, a.pr, a.sha, token)
    check_pause_all(a.repo, token)
    mine = post_comment(a.repo, a.pr, token, body)
    try:
        first = first_lease(a, token, mine, builders, risky, into_main, known)
        if not first:
            check_head(a.repo, a.pr, a.sha, token)
    except (Refused, OSError, http.client.HTTPException) + UNREADABLE as err:
        why = str(err).replace(" Nothing was posted.", "") or type(err).__name__
        raise Refused("Your lease comment (id %d) is on the PR, but this could not make sure that you have the job, so don't "
                      "start: %s" % (mine, why))
    if first:
        raise Refused("Lease lost: %s posted an earlier %s lease on %s. Stop and skip this job. "
                      "Your lease comment (id %d) does not count." % (first, a.role, a.sha[:8], mine))
    print("Lease won: %s on PR #%d at %s by seat %s (%s) (comment id %d)."
          % (a.role, a.pr, a.sha, a.seat, a.provider, mine))
    return 0


def look_for_place(a, token, known):
    """(whether this seat holds the lease already, who built it, risky, into main). Refused when it may not take the job,
    or when there is no free place. Only reads."""
    check_pause_all(a.repo, token)
    check_head(a.repo, a.pr, a.sha, token)
    check_not_builder(a, token)
    builders = builder_info(a.repo, a.pr, token, fail_closed=a.role in CHECK_ROLES)
    into_main = base_ref(a.repo, a.pr, token) == "main"
    risky = bool(builders[3]) and into_main
    if into_main and a.role in FINAL_ROLES:
        check_confirmed_model(a)
    if a.model:
        check_model(a, builders, risky)
        if into_main:
            check_top_model(a)
    comments, _ = read_comments(a.repo, a.pr, a.sha, token, known) if into_main else (list_comments(a.repo, a.pr, token), ())
    existing, limit = places_for(a, comments, builders, risky, into_main)
    held = any(l["seat"] == a.seat for l in existing[:limit])
    done = results_for(comments, a.role, a.sha)
    if not held and len(existing) >= limit and len(done) >= slots(a, risky):
        raise Refused("The %s lease on %s is taken (%s), and the result is posted. Skip this job."
                      % (a.role, a.sha[:8], ", ".join(str(l["seat"]) for l in existing)))
    if not held and len(existing) >= limit:
        raise Refused("The %s lease on %s is already held by %s. Skip this job, unless that lease is dead "
                      "(no update for 30 minutes), in which case say so on the PR first."
                      % (a.role, a.sha[:8], ", ".join(str(l["seat"]) for l in existing)))
    return held, builders, risky, into_main


def first_lease(a, token, mine, builders, risky, into_main, known):
    """The seat whose lease came before this one, comment number mine. None when this one has a place."""
    if not a.no_settle:
        time.sleep(SETTLE_SECONDS)
    before = len(known)

    def look():
        who, is_risky = builders, risky
        if len(known) > before:  # the look before this one was slow, so who built it can have changed too
            check_not_builder(a, token)
            who = builder_info(a.repo, a.pr, token, fail_closed=a.role in CHECK_ROLES)
            is_risky = bool(who[3]) and into_main
        comments = (read_comments(a.repo, a.pr, a.sha, token, known)[0] if into_main
                    else list_comments(a.repo, a.pr, token))
        return review_slots(a, comments, who, is_risky)
    leases, limit = settled(look, known)
    if mine in [l["id"] for l in leases[:limit]]:
        return None
    return leases[0]["seat"] if leases else "another seat"


def do_result(a, token):
    if a.provider == "openrouter" and not outside_model(a.seat, a.model):
        raise Refused("An OpenRouter result needs a model from an outside company, like moonshotai/kimi, and the seat "
                      "named after it, like openrouter-moonshotai. Nothing was posted.")
    known = {}
    body = settled(lambda: checked_result(a, token, known), known)
    if a.dry_run:
        print(body)
        print("\nDry run. Nothing was posted.")
        return 0
    check_head(a.repo, a.pr, a.sha, token)
    cid = post_comment(a.repo, a.pr, token, body)
    print("Result posted: %s %s on PR #%d at %s by seat %s (%s) (comment id %d)."
          % (a.role, a.verdict, a.pr, a.sha, a.seat, a.provider, cid))
    return 0


def checked_result(a, token, known):
    """The result as it will be posted, when this seat may post it. Only reads."""
    check_head(a.repo, a.pr, a.sha, token)
    check_not_builder(a, token)
    if not a.model:
        raise Refused("--model is required for a result, so the model used can be checked. Nothing was posted.")
    builders = builder_info(a.repo, a.pr, token, fail_closed=a.role in CHECK_ROLES)
    into_main = base_ref(a.repo, a.pr, token) == "main"
    risky = bool(builders[3]) and into_main
    check_model(a, builders, risky)
    comments, _ = read_comments(a.repo, a.pr, a.sha, token, known) if into_main else (list_comments(a.repo, a.pr, token), ())
    leases, limit = review_slots(a, comments, builders, risky, posting=True)
    holders = [l["seat"] for l in leases[:limit]]
    if not leases and a.role in CHECK_ROLES:
        raise Refused("No live %s lease on %s. Take the lease first. Nothing was posted." % (a.role, a.sha[:8]))
    if leases and a.seat not in holders:
        raise Refused("The %s lease on %s is held by %s, not seat %s. Nothing was posted."
                      % (a.role, a.sha[:8], ", ".join(str(h) for h in holders), a.seat))
    notes = ""
    if a.file:
        with open(a.file, encoding="utf-8") as fh:
            notes = fh.read()
    elif a.notes:
        notes = a.notes
    body = build_result(a.role, a.sha, a.seat, a.provider, a.verdict, notes, a.pr, a.model, a.final)
    if into_main and a.role in FINAL_ROLES and a.verdict == "pass" and not a.final:
        raise Refused("On a PR into main, a %s pass counts only when it is final. Do the full check, then add --final. "
                      "Nothing was posted." % a.role)
    if a.verdict == "pass" and a.final:
        check_top_model(a)
    if (a.role in CHECK_ROLES and a.verdict == "pass" and not filled_in(ALONE_LINE, notes)
            and on_builders_model(a.role, a.provider, known_model(a.model, (a.provider,)), builders, risky)):
        raise Refused("Model %s built PR #%d, so another company must do this %s. Only if none can, a fresh session on the top "
                      "model may do it, and its findings say why on one line: '%s: <why none could>'. Nothing was posted."
                      % (a.model, a.pr, a.role, ALONE_LINE))
    missing = left_out(a.role, body)
    if missing and a.role == "plan-check":
        raise Refused("A plan-check pass must link the plan's passed check, on one line: 'Plan check: <link>'. The link "
                      "goes to the comment on the plan's PR in Questing-Ops, and ends in #issuecomment- or "
                      "#pullrequestreview- and a number. "
                      "Nothing was posted.")
    if missing and a.role == "phone-check":
        raise Refused("A phone-check pass must say what you checked, on one line: 'Phone run: <what you checked>'. "
                      "Nothing was posted.")
    if missing:
        raise Refused("A final probe pass must fill in these lines, each with its answer on the same line: %s. "
                      "If one does not apply, say why there. Nothing was posted." % ", ".join(m + ":" for m in missing))
    return body


SPEED_PROOF_RE = re.compile(r"<!-- questing-speed-proof sha=([0-9a-f]{40}) -->")
SPEED_BEFORE_RE = re.compile(r"Before: median ([0-9.]+) s over (\d+) runs")
SPEED_AFTER_RE = re.compile(r"After: median ([0-9.]+) s over (\d+) runs")
SPEED_BEFORE_SHA_RE = re.compile(r"Before: median [0-9.]+ s over \d+ runs \(commit ([0-9a-f]{0,40})\)")
SPEED_AFTER_SHA_RE = re.compile(r"After: median [0-9.]+ s over \d+ runs \(commit ([0-9a-f]{7,40})\)")
SPEED_MIN_RUNS = 3
# One gain can't be timed locally: how long a job waits to be claimed. Such a PR says so on this line, and its speed-fix
# issue stays open until the live number is under budget (Skyy, Dec 28, 2026). See "Speed proof" in the README.
# Four spaces or a tab in front make a line an example in Markdown, so it doesn't count.
OWN_LINE = r"^ {0,3}(?:[-*] {1,4})?"
LIVE_PROOF_LINE = re.compile(OWN_LINE + r"speed proof[ \t]*:[ \t]*live\b(.*)$", re.I | re.M)
LIVE_PROOF_FORM = "Speed proof: live, after <what has to be on first>"
# The waits Skyy's yes covers. Adding another one needs its own yes.
LIVE_STAGES = ("claim_wait_min",)
MAX_PR_COMMITS = 250  # GitHub lists no more than this for one PR
SPEED_ISSUE_TITLE = re.compile(r"Speed fix: (\w+) is over budget\b")  # how stage_metrics.py names them
DECISION_LINK = re.compile(OWN_LINE + r"decision[ \t]*:[ \t]*https://github\.com/SkyyPlayz/Questing-Ops/blob/[0-9a-f]{40}/01-goals/"
                           r"DECISIONS\.md(?:\?plain=1)?#L[1-9]\d*\s*$", re.I | re.M)
# Hidden notes and code blocks. A fence closes only on a line of its own that is at least as long.
NOT_SHOWN = re.compile(r"<!--.*?(?:-->|\Z)|^[ \t]*(`{3,}|~{3,}).*?(?:^ {0,3}\1[`~]*[ \t]*\r?$|\Z)|<(pre|code)\b.*?(?:</\2>|\Z)",
                       re.S | re.M | re.I)
OK_CHECK_CONCLUSIONS = ("success", "skipped", "neutral")
# The job in review-gate.yml that runs this gate. It can't wait for itself. Its answer is the review-gate status.
GATE_JOB = "review-gate-run"


def label_names(item):
    """An item that came without its labels is an error, never an item with none."""
    return set((l["name"] if isinstance(l, dict) else l).lower() for l in item["labels"])


LOCAL_REF_RE = re.compile(
    r"(?:(?<![\w/])(?:([\w.-]+/[\w.-]+))?#(\d+)\b)|(?:https://github\.com/([\w.-]+/[\w.-]+)/(?:issues|pull)/(\d+))"
    r"|(?:\bGH-(\d+)\b)", re.I)
# GitHub's own closing words, and "Part of", which is how a part PR names its job here.
CLOSING_WORDS = r"fix(?:e[sd])?|close[sd]?|resolve[sd]?"
REF_AFTER = r"\b(?:%s)\b[\s:*_]*((?:https://github\.com/|GH-|[\w.-]+/[\w.-]+#|#)[\w./-]*)"
JOB_REF_RE = re.compile(REF_AFTER % (CLOSING_WORDS + r"|part\s+of(?:\s+issue)?"), re.I)
CLOSING_REF_RE = re.compile(REF_AFTER % CLOSING_WORDS, re.I)


LINKED_ISSUES_QUERY = """query($owner: String!, $name: String!, $pr: Int!, $closingAfter: String, $timelineAfter: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $pr) {
      closingIssuesReferences(first: 50, after: $closingAfter) {
        nodes { number repository { nameWithOwner } }
        pageInfo { hasNextPage endCursor }
      }
      timelineItems(first: 100, after: $timelineAfter, itemTypes: [CONNECTED_EVENT, CROSS_REFERENCED_EVENT]) {
        nodes {
          __typename
          ... on ConnectedEvent { subject { __typename ... on Issue { number repository { nameWithOwner } } } }
          ... on CrossReferencedEvent { source { __typename ... on Issue { number repository { nameWithOwner } } } }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}"""
NO_LINK_MESSAGE = ("PR #%d has no linked job issue with a claim. Link the job issue: 'Fixes #N' in the PR body, "
                   "or the Development sidebar. Nothing was posted.")
BODY_CANDIDATE_RE = re.compile(r"(?:#|/issues/|\bGH-)(\d+)", re.I)


def linked_job_issues(repo, pr, token):
    """(strict, loose) job issue numbers GitHub links to this PR, in this repository only.

    Strict: closingIssuesReferences and CONNECTED_EVENT issues. They can prove a claimed job.
    Loose: those plus CROSS_REFERENCED_EVENT mentions. builder_info decides which mentions count.
    Both connections are read page by page. Raises Refused if GitHub fails or answers badly.
    """
    owner, _, name = repo.partition("/")
    strict, loose = set(), set()
    closing_after = None
    timeline_after = None
    closing_done = False
    timeline_done = False
    while not (closing_done and timeline_done):
        try:
            data = api("POST", "/graphql", token, {"query": LINKED_ISSUES_QUERY,
                                                   "variables": {"owner": owner, "name": name, "pr": pr,
                                                                  "closingAfter": closing_after,
                                                                  "timelineAfter": timeline_after}})
        except Refused as err:
            if err.status == 403:
                return linked_job_issues_rest(repo, pr, token)
            raise Refused("Could not read the job issues linked to PR #%d (%s). Cannot prove who built it, "
                          "so the builder check fails closed. Nothing was posted. Retry later." % (pr, err))
        try:
            if not isinstance(data, dict) or data.get("errors"):
                raise ValueError("GraphQL errors or no data")
            pull = data["data"]["repository"]["pullRequest"]
            for key in ("closingIssuesReferences", "timelineItems"):
                if key == "closingIssuesReferences" and closing_done:
                    continue
                if key == "timelineItems" and timeline_done:
                    continue
                conn = pull[key]
                nodes = conn["nodes"]
                page = conn["pageInfo"]
                if not isinstance(nodes, list) or type(page["hasNextPage"]) is not bool:
                    raise ValueError("bad %s" % key)
                for node in nodes:
                    connected = False
                    if key == "closingIssuesReferences":
                        item = node
                        connected = True
                    else:
                        kind = node.get("__typename")
                        if kind == "ConnectedEvent":
                            item = node.get("subject")
                            connected = True
                        elif kind == "CrossReferencedEvent":
                            item = node.get("source")
                        else:
                            raise ValueError("unexpected timeline item")
                        if not isinstance(item, dict):
                            raise ValueError("timeline item without a subject")
                        if item.get("__typename") not in ("Issue", "PullRequest"):
                            raise ValueError("connected item without a readable type")
                        if item.get("__typename") != "Issue":
                            continue
                    if not isinstance(item.get("number"), int) or not isinstance(item.get("repository"), dict):
                        raise ValueError("linked item without a number or repository")
                    repo_name = item["repository"].get("nameWithOwner")
                    if not isinstance(repo_name, str) or not repo_name:
                        raise ValueError("linked item without a repository name")
                    if repo_name.lower() == repo.lower():
                        loose.add(item["number"])
                        if connected:
                            strict.add(item["number"])
                if page["hasNextPage"] is True:
                    cursor = page.get("endCursor")
                    if not isinstance(cursor, str) or not cursor:
                        raise ValueError("missing cursor")
                    if key == "closingIssuesReferences":
                        closing_after = cursor
                    else:
                        timeline_after = cursor
                elif key == "closingIssuesReferences":
                    closing_done = True
                else:
                    timeline_done = True
        except (KeyError, TypeError, ValueError, AttributeError) as err:
            raise Refused("GitHub sent a linked-issue answer that could not be read for PR #%d (%s). Cannot prove who "
                          "built it, so the builder check fails closed. Nothing was posted. Retry later." % (pr, err))
    return sorted(strict), sorted(loose)


def linked_job_issues_rest(repo, pr, token):
    """The same answer for sessions whose network blocks GraphQL, like Claude's cloud.

    REST lists mentions with their issue number. It shows that an issue was linked in the sidebar, but not which one,
    so that case is refused. Strict is None, because REST does not say which issues the PR closes. Proof of the job then
    comes from the 'Fixes #N' line in the PR body.
    """
    loose, sidebar, page = set(), 0, 1
    while True:
        batch = api("GET", "/repos/%s/issues/%d/timeline?per_page=100&page=%d" % (repo, pr, page), token)
        try:
            if not isinstance(batch, list):
                raise TypeError("not a list")
            for event in batch:
                sidebar += {"connected": 1, "disconnected": -1}.get(event["event"], 0)
                if event["event"] != "cross-referenced":
                    continue
                issue = event["source"]["issue"]
                if "pull_request" not in issue and issue["repository"]["full_name"].lower() == repo.lower():
                    loose.add(int(issue["number"]))
        except (KeyError, TypeError, ValueError, AttributeError):
            raise Refused("GitHub sent a timeline that could not be read for PR #%d. Cannot prove who built it, so the "
                          "builder check fails closed. Nothing was posted. Retry later." % pr)
        if len(batch) < 100:
            break
        page += 1
    if sidebar > 0:
        raise Refused("PR #%d has a job issue linked in the sidebar, and this session cannot see which one. "
                      "Put 'Fixes #N' in the PR body and remove the sidebar link. Nothing was posted." % pr)
    return None, sorted(loose)


STRICT_LINE = re.compile(r"^\s*(?:Fixes|Closes|Resolves) #(\d+)\s*$", re.I | re.M)


def strict_body_refs(repo, body):
    """A strict body ref is only a whole line: Fixes #N, Closes #N, or Resolves #N.

    Nothing else in the body is strict. Other refs only add exclusions.
    """
    return sorted(set(int(m.group(1)) for m in STRICT_LINE.finditer(body or "")))


def body_issue_refs(body):
    """Every number in the PR body that may be an issue, in any repo. For openrouter_review.py, which keeps more PRs back when in doubt."""
    nums = set()
    for m in BODY_CANDIDATE_RE.finditer(body or ""):
        nums.add(int(m.group(1)))
    return sorted(nums)


MARKDOWN_LINK = re.compile(r"\[[^\]\n]*\]\(\s*<?([^\s)>]+)[^)\n]*\)")


def issue_refs(repo, body):
    """Issues of this repo that a PR body names in any way. A link counts by where it goes, not by its text."""
    return local_issue_refs(repo, MARKDOWN_LINK.sub(r" \1 ", body or ""))


def job_refs(repo, body, pattern=JOB_REF_RE):
    """Issues of this repo that a PR body says it finishes, or is part of. They can't be passed over as another job."""
    refs = (m.group(1) for m in pattern.finditer(MARKDOWN_LINK.sub(r" \1 ", body or "")))
    return sorted(set(n for ref in refs for n in local_issue_refs(repo, ref)))


def local_issue_refs(repo, body):
    """Issue numbers this PR body refers to in this repository (bare #N, or a URL or owner/repo#N naming this repo)."""
    nums = set()
    for m in LOCAL_REF_RE.finditer(body or ""):
        owner_repo = m.group(1) or m.group(3)
        num = m.group(2) or m.group(4) or m.group(5)
        if owner_repo and owner_repo.lower() != repo.lower():
            continue
        nums.add(int(num))
    return sorted(nums)


def is_speed_fix(repo, pull, token):
    """A speed-fix PR has the speed-fix label, links a speed-fix issue, or says 'Speed-fix: yes'."""
    if "speed-fix" in label_names(pull):
        return True
    body = pull.get("body") or ""
    if re.search(r"^\s*(?:[-*]\s*)?speed-fix\s*:\s*\**\s*yes\b", body, re.I | re.M):
        return True
    for num in local_issue_refs(repo, body):
        try:
            issue = api("GET", "/repos/%s/issues/%d" % (repo, num), token)
        except Refused as err:
            if is_gone(err):
                continue  # no such issue in this repo, so not a speed-fix link
            raise Refused("Could not read linked issue #%d to tell whether this is a speed-fix PR (%s). Gate not ready." % (num, err))
        if "speed-fix" in label_names(issue):
            return True
    return False


def speed_proof_problems(comments, sha, base_shas=()):
    """Check the newest speed proof comment on this head. Empty list means proven faster."""
    proofs = []
    for c in comments:
        m = SPEED_PROOF_RE.search(c.get("body") or "")
        if m and m.group(1) == sha:
            proofs.append(c)
    if not proofs:
        return ["speed-fix: no before and after benchmark posted for this head. Run tools/stage-metrics/bench.py and post its proof comment"]
    body = proofs[-1].get("body") or ""
    b, a = SPEED_BEFORE_RE.search(body), SPEED_AFTER_RE.search(body)
    if not b or not a:
        return ["speed-fix: the benchmark proof on this head is missing the before or after median"]
    problems = []
    if int(b.group(2)) < SPEED_MIN_RUNS or int(a.group(2)) < SPEED_MIN_RUNS:
        problems.append("speed-fix: the benchmark needs a median of at least %d runs before and after" % SPEED_MIN_RUNS)
    if float(a.group(1)) >= float(b.group(1)):
        problems.append("speed-fix: not proven faster (before median %s s, after median %s s)" % (b.group(1), a.group(1)))
    if "Proven faster: yes" not in body:
        problems.append("speed-fix: the benchmark proof does not say 'Proven faster: yes'")
    m = SPEED_AFTER_SHA_RE.search(body)
    if not m:
        problems.append("speed-fix: the benchmark proof does not name the commit measured after the change")
    elif not sha.startswith(m.group(1)):
        problems.append("speed-fix: the after benchmark was measured on %s, not on this head %s" % (m.group(1), sha[:12]))
    b = SPEED_BEFORE_SHA_RE.search(body)
    if not b or len(b.group(1)) < 7:
        problems.append("speed-fix: the benchmark proof does not name the base commit measured before the change")
    elif sha.startswith(b.group(1)):
        problems.append("speed-fix: the before benchmark was measured on the head, not on the base")
    elif not base_shas:
        problems.append("speed-fix: could not find this PR's base commit to check the before benchmark")
    elif not any(base.startswith(b.group(1)) for base in base_shas if base):
        problems.append("speed-fix: the before benchmark was measured on %s, not on this PR's base (%s)"
                        % (b.group(1), ", ".join(base[:12] for base in base_shas if base)))
    return problems


def live_proof_line(pull):
    """The PR body's 'Speed proof: live' line, or None. A line people can't see on the PR doesn't count."""
    return LIVE_PROOF_LINE.search(NOT_SHOWN.sub("", pull.get("body") or ""))


def live_proof_problems(repo, pr, pull, line, token):
    """What still stops this PR from proving its speed live. Empty list means it may skip the local benchmark.

    Only the benchmark is skipped. Every speed-fix issue the PR names or closes, in its body, title, commits or sidebar, has to
    be a wait that can be proven live, open, and still open after the merge, because that issue is what holds the live proof.
    """
    problems = []
    if not re.match(r"\W*after\s+\w", line.group(1), re.I):
        problems.append("speed-fix: the live proof line must say what has to be on first, like '%s'" % LIVE_PROOF_FORM)
    body = pull.get("body") or ""
    if not DECISION_LINK.search(NOT_SHOWN.sub("", body)):
        problems.append("speed-fix: a live proof needs a link to Skyy's yes, on a line of its own like 'Decision: <link>', to its line "
                        "in Questing-Ops 01-goals/DECISIONS.md at a full commit")
    texts = [pull.get("title") or "", body]
    commits = plain_list("/repos/%s/pulls/%d/commits?" % (repo, pr), "commits on this PR", token)
    if len(commits) >= MAX_PR_COMMITS:
        raise Refused("GitHub lists only the first %d commits of PR #%d, so the rest can't be checked for the speed issues they "
                      "name. Gate not ready." % (MAX_PR_COMMITS, pr))
    for commit in commits:
        try:
            texts.append(commit["commit"]["message"] or "")
        except (KeyError, TypeError):
            raise Refused("GitHub sent a commit on PR #%d that could not be read. Gate not ready." % pr)
    closed = set(linked_job_issues(repo, pr, token)[0] or [])  # also sees an issue linked in the sidebar
    named = set()
    for text in texts:
        closed |= set(job_refs(repo, text, CLOSING_REF_RE))
        named |= set(local_issue_refs(repo, text)) | set(job_refs(repo, text))
    issues = []
    for num in sorted(named | closed):
        try:
            issue = api("GET", "/repos/%s/issues/%d" % (repo, num), token)
        except Refused as err:
            if is_gone(err):
                continue
            raise Refused("Could not read linked issue #%d to check the live speed proof (%s). Gate not ready." % (num, err))
        if "speed-fix" in label_names(issue) and "pull_request" not in issue:
            issues.append((num, issue))
    in_body = local_issue_refs(repo, NOT_SHOWN.sub("", body))
    if not any(num in in_body for num, _ in issues):
        problems.append("speed-fix: a live proof must name its speed-fix issue in the PR body, like 'Part of #N'. That issue holds "
                        "the live proof")
    for num, issue in issues:
        stage = SPEED_ISSUE_TITLE.match(issue.get("title") or "")
        if not stage or stage.group(1) not in LIVE_STAGES:
            problems.append("speed-fix: #%d needs the benchmark. Only %s can be proven live"
                            % (num, ", ".join(LIVE_STAGES)))
        if issue.get("state") != "open":
            problems.append("speed-fix: #%d is not open. It has to stay open until its live number is under budget" % num)
        if num in closed:
            problems.append("speed-fix: merging this PR would close #%d, which has to stay open until its live number is under "
                            "budget. Write 'Part of #%d', and give this PR a job issue of its own to finish. Look in the "
                            "title, the body, the commit messages and the sidebar" % (num, num))
    return problems


def base_commits(repo, pull, token):
    """The PR base commit and the merge base of the head with it. Empty when they cannot be read."""
    base_sha = ((pull.get("base") or {}).get("sha") or "").lower()
    head = ((pull.get("head") or {}).get("sha") or "").lower()
    found = [base_sha] if base_sha else []
    if base_sha and head:
        try:
            cmp = api("GET", "/repos/%s/compare/%s...%s" % (repo, base_sha, head), token) or {}
            mb = ((cmp.get("merge_base_commit") or {}).get("sha") or "").lower()
            if mb and mb not in found:
                found.append(mb)
        except Refused:
            pass
    return found


# The two jobs in phone-journeys.yml that open the app on a simulated phone.
PHONE_WORKFLOW = "phone-journeys.yml"
PHONE_WORKFLOW_FILE = ".github/workflows/" + PHONE_WORKFLOW
PHONE_CHECKS = ("phone-journeys-iphone", "phone-journeys-android")
PHONE_RUN_TITLE = "Phone journeys for #%d into %s"  # the workflow's run-name
# When that workflow starts them for a PR into main. A test keeps these the same as the workflow. The gate works it out
# itself, so a phone run that should have started and didn't is never taken for one that wasn't needed.
# \Z is the workflow's $. Here $ would also match before a line break at the end of a name.
MARKDOWN_FILE = r"\.(md|mdx|markdown)\Z"
APP_FILE = r"^(app/|server/|shared/|package\.json\Z|package-lock\.json\Z|tsconfig\.base\.json\Z)"
PHONE_RUN_FILE = (r"^(\.github/workflows/phone-journeys\.yml\Z|\.maestro/|tests/journeys/|app/journey/|"
                  r"app/app\.config\.ts\Z|app/package\.json\Z)")
MOST_FILES = 3000  # GitHub never lists more of a PR's files than this


def phones_needed(files, from_section):
    """Whether a PR into main with these files needs the simulated phones."""
    code = [f for f in files if not re.search(MARKDOWN_FILE, f)]
    return (len(files) >= MOST_FILES or (from_section and bool(code)) or any(re.search(APP_FILE, f) for f in code)
            or any(re.search(PHONE_RUN_FILE, f) for f in files))


def whole_list(path, key, token):
    """Every item of one of GitHub's counted lists. A list that is missing or cut short is refused, never taken as empty."""
    items, page = [], 1
    while True:
        data = api("GET", "%s&per_page=100&page=%d" % (path, page), token)
        data = data if isinstance(data, dict) else {}
        batch, total = data.get(key), data.get("total_count")
        if not isinstance(batch, list) or not all(isinstance(i, dict) for i in batch) or type(total) is not int:
            raise Refused("GitHub did not give the list of %s. Try again." % key.replace("_", " "))
        items.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    if len(items) < total:
        raise Refused("GitHub gave only %d of %d %s. Try again." % (len(items), total, key.replace("_", " ")))
    return items


def changed_files(repo, pull, number, token):
    """Every file the PR changes, and the old place of each moved one. A list that is not whole is refused."""
    files, page = [], 1
    while True:
        batch = api("GET", "/repos/%s/pulls/%d/files?per_page=100&page=%d" % (repo, number, page), token)
        if not isinstance(batch, list) or not all(isinstance(f, dict) and f.get("filename") for f in batch):
            raise Refused("GitHub did not give the list of changed files. Try again.")
        files.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    total = pull.get("changed_files")
    if not isinstance(total, int) or len(files) < min(total, MOST_FILES):
        raise Refused("GitHub gave only %d of %s changed files. Try again." % (len(files), total))
    return [f["filename"] for f in files] + [f["previous_filename"] for f in files if f.get("previous_filename")]


def plain_list(path, what, token):
    """Every item of one of GitHub's plain lists."""
    items, page = [], 1
    while True:
        batch = api("GET", "%sper_page=100&page=%d" % (path, page), token)
        if not isinstance(batch, list) or not all(isinstance(i, dict) for i in batch):
            raise Refused("GitHub did not give the list of %s. Try again." % what)
        items.extend(batch)
        if len(batch) < 100:
            return items
        page += 1


# GitHub starts a run a few seconds after the event it is for.
RUN_STARTS_WITHIN = timedelta(minutes=1)


def runs_for_this_pr(repo, pull, number, runs, token):
    """The runs that GitHub started for this PR, on the base it has now.

    A commit can be on two PRs, and a PR can change its base. GitHub doesn't record which one a run was for, so
    phone-journeys.yml puts both in the run's title. That title comes from the copy of the file that ran, and another base
    has its own copy. So a run must also have started after this PR opened and last changed its base, while no other PR
    from this branch was open. GitHub keeps those times.
    """
    head = pull["head"]
    title, home = PHONE_RUN_TITLE % (number, pull["base"]["ref"]), (head.get("repo") or {}).get("id")
    mine = [r for r in runs if r.get("display_title") == title and r.get("head_branch") == head["ref"]
            and isinstance(home, int) and (r.get("head_repository") or {}).get("id") == home
            and isinstance(r.get("check_suite_id"), int)]
    if not mine:
        return []

    def when(value):
        moment = parse_time(value)
        if moment is None:
            raise Refused("GitHub gave a time that could not be read. Try again.")
        return moment

    since = when(pull.get("created_at"))
    for event in plain_list("/repos/%s/issues/%d/events?" % (repo, number), "the PR's events", token):
        if not isinstance(event.get("event"), str):
            raise Refused("GitHub gave an event on the PR that could not be read. Try again.")
        if event["event"] in ("base_ref_changed", "automatic_base_change_succeeded"):
            since = max(since, when(event.get("created_at")) + RUN_STARTS_WITHIN)
    pulls = plain_list("/repos/%s/pulls?state=all&head=%s&" % (repo, urllib.parse.quote(head["label"], safe="")),
                       "PRs from this branch", token)
    if number not in [p["number"] for p in pulls]:
        raise Refused("GitHub did not give every PR from this branch. Try again.")
    others = []
    for p in pulls:
        if p["number"] != number:
            end = when(p["closed_at"]) if p.get("closed_at") else None
            if end and p["head"]["sha"] == head["sha"]:
                end += RUN_STARTS_WITHIN
            others.append((when(p["created_at"]), end))
    return [r for r in mine for t in [when(r.get("created_at"))]
            if t >= since and not any(start <= t and (end is None or t <= end) for start, end in others)]


def phone_problems(repo, pull, number, token, needed):
    """What is wrong with the simulated phones on this exact head. Only a finished pass of the phone workflow, started
    for this PR on the base it has now, counts.

    A phone that was not needed but started anyway must pass too.
    """
    sha = pull["head"]["sha"].lower()
    listed = whole_list("/repos/%s/actions/workflows/%s/runs?head_sha=%s&event=pull_request" % (repo, PHONE_WORKFLOW, sha),
                        "workflow_runs", token)
    started = runs_for_this_pr(repo, pull, number, listed, token)
    suites = {r["check_suite_id"] for r in started}
    # filter=all: a phone that is run again must not be hidden behind its older answer.
    checks = whole_list("/repos/%s/commits/%s/check-runs?filter=all" % (repo, sha), "check_runs", token)
    problems = []
    for name in PHONE_CHECKS:
        found = [r for r in checks if r.get("name") == name and (r.get("check_suite") or {}).get("id") in suites]
        # A skipped run never opened the app, so it says nothing, good or bad.
        newest = max((r for r in found if r.get("conclusion") != "skipped"), key=lambda r: r["id"], default=None)
        if newest is None:
            if needed and any(r.get("status") != "completed" for r in started):
                problems.append("%s is not finished" % name)
            elif needed and found:
                problems.append("%s was skipped on this head, so it never opened the app" % name)
            elif needed and listed and not started:
                problems.append("%s did not run for this PR on the base it has now. The runs on this head are, or could "
                                "be, for another PR or base. Close any other PR from this branch, wait a minute, then close "
                                "and reopen this PR" % name)
            elif needed:
                problems.append("%s did not run on this head" % name)
        elif newest.get("status") != "completed":
            problems.append("%s is not finished" % name)
        elif newest.get("conclusion") != "success":
            problems.append("%s ended with %s" % (name, newest.get("conclusion")))
    if not problems and any(r.get("status") != "completed" for r in started):
        problems.append("a phone run on this head is not finished")  # started again, and its phones are not listed yet
    return problems


def ci_problems(repo, sha, token, base="", label="speed-fix"):
    """Every check run on the head must be finished and pass. No checks means not proven."""
    try:
        listed = whole_list("/repos/%s/commits/%s/check-runs?filter=latest" % (repo, sha), "check_runs", token)
    except Refused as err:
        return ["%s: could not read CI checks on this head (%s)" % (label, err)]
    runs = [r for r in listed if r.get("name") != GATE_JOB]
    if not runs:
        return [label + ": no CI checks found on this head, so tests are not proven to pass"]
    bad = []
    for r in runs:
        if r.get("status") != "completed":
            bad.append("%s (not finished)" % r.get("name"))
        elif (r.get("conclusion") or "") not in OK_CHECK_CONCLUSIONS:
            bad.append("%s (%s)" % (r.get("name"), r.get("conclusion")))
    if bad:
        return [label + ": CI checks not all passing: " + ", ".join(bad)]
    # PRs into main (and the merge queue) need the full checks. Part PRs into a section branch need the soft checks.
    wanted = ("full-checks",) if base == "main" else ("soft-checks", "full-checks")
    tests = [r for r in runs if (r.get("name") or "") in wanted]
    if not any(r.get("status") == "completed" and r.get("conclusion") == "success" for r in tests):
        return [label + ": the %s test job did not run and pass on this head" % " or ".join(wanted)]
    return []


GATE_ROLES = ("critic", "shield", "probe")


def read_gate(a, token):
    """Read-only. Print what the gate sees. Return the head it looked at, whether the PR goes into main, and the problems."""
    try:
        return look_at_gate(a, token)
    except UNREADABLE as err:
        raise Refused("GitHub sent an answer the gate could not read (%s: %s). Run the gate again. If it says the same "
                      "twice, the gate itself needs a fix."
                      % (type(err).__name__, err)) from err


def look_at_gate(a, token):
    pull = get_pull(a.repo, a.pr, token)
    sha = pull["head"]["sha"].lower()
    base = (pull.get("base") or {}).get("ref") or ""
    into_main = base == "main"
    from_section = goes_into_main_as_section(pull)
    problems_base = []
    if not into_main and not base.startswith("section/"):
        problems_base.append("unsupported base %s: only PRs into main or section/** are gated here" % (base or "unknown"))
    builders = seats, provs, where, risky, bmodels = builder_info(a.repo, a.pr, token)
    print("PR #%d head %s, base %s" % (a.pr, sha, base or "unknown"))
    comments, unsure = read_comments(a.repo, a.pr, sha, token) if into_main else (list_comments(a.repo, a.pr, token), ())
    problems = list(problems_base)
    if not seats and where != "human claim":
        problems.append("builder seat unknown: add 'Builder seat:', 'Builder provider:' and 'Builder model:' to the PR body")
    if risky is None:
        problems.append("risky not stated: add 'Risky: yes' or 'Risky: no' to the PR body")
    print("Builder: seat %s, provider %s, model %s (from %s). Risky: %s"
          % (", ".join(sorted(seats)) or "unknown", ", ".join(sorted(provs)) or "unknown",
             ", ".join(sorted(bmodels)) or "unknown", where,
             {True: "yes", False: "no", None: "not stated"}[risky]
             + (" (%s)" % builders.why_risky if builders.why_risky else "")
             + ("" if into_main or not risky else " (risky counts only on the section-to-main PR)")))
    paused = pause_all_issues(a.repo, token)
    if paused:
        problems.append("pause-all kill switch active on %s: no merges until Skyy removes it" % ", ".join("#%s" % n for n in paused))
    risky_final = bool(risky) and into_main
    required_roles = GATE_ROLES if into_main else ()  # a part PR needs only its checks, no review
    if from_section:
        required_roles += ("plan-check",)
    files = changed_files(a.repo, pull, a.pr, token) if into_main else []
    # The PR runs its own copy, so green phones alone don't prove anything. A list this long may leave the file out.
    if PHONE_WORKFLOW_FILE in files or len(files) >= MOST_FILES:
        required_roles += ("phone-check",)
    role_passes = {}
    for role in required_roles + ("compliance",):
        need = 2 if risky_final and role in GATE_ROLES else 1
        res = [(r, why_not_counted(role, r, builders, risky_final)) for r in results_for(comments, role, sha)]
        res = [dict(r, verdict="same-model") if why else r for r, why in res if why in ("", "model")]
        passes = [r for r in res if r["verdict"] == "pass"]
        passing_seats = {r["seat"] for r in passes if r["seat"]}  # one seat counts once, however often it posts
        fails = [r for r in res if r["verdict"] == "fail"]
        state = "ok"
        if role not in required_roles and not res:
            state = "no result, and none is needed"
        elif fails:
            state = "fail by " + ", ".join(str(r["seat"]) for r in fails)
        elif places(passing_seats) < need:
            state = "needs %d pass, has %d" % (need, places(passing_seats))
            if places(passing_seats) < len(passing_seats):
                state += " (OpenRouter seats count as one. The other must be a native seat or a person)"
            if any(r["verdict"] == "same-model" for r in res):
                state += (" (a pass used the builder's model, which counts only on a top model and with the line "
                          "'%s: <why none could>')" % ALONE_LINE)
        if role in required_roles:
            for seat, why in incomplete_passes(comments, role, sha):
                if why == UNCLEAR:
                    continue  # it gets its own line below
                skipped = "the pass by %s does not count, because %s" % (seat, why)
                print("%s: %s" % (role, skipped))
                if state != "ok":
                    state += "; " + skipped
        if role in required_roles and state != "ok":
            problems.append("%s: %s" % (role, state))
        if role == "compliance" and fails:
            problems.append("compliance: %s" % state)
        role_passes[role] = passes
        print("%s: %s%s" % (role, state, "".join(" [%s/%s/%s %s%s]" % (
            r["seat"], r["provider"], r["model"], r["verdict"], (" final" if r["final"] else "") +
            (" by " + r["account"] if r["account"] else "") +
            (" from " + r["from"][:8] if r["from"] else "")) for r in res)))
    for role in GATE_ROLES + SINGLE_ROLES:  # a fail blocks, even where no result is needed
        fails = [r for r in results_for(comments, role, sha) if r["verdict"] == "fail"]
        if fails and role not in required_roles:
            msg = "%s: fail by %s" % (role, ", ".join(str(r["seat"]) for r in fails))
            problems.append(msg)
            print(msg)
    for role in CHECK_ROLES:  # it may be meant as a fail, so it blocks until somebody makes it clear
        for seat, why in incomplete_passes(comments, role, sha):
            if why == UNCLEAR:
                problems.append("%s: the result by %s can't be read, because %s. Edit it to say one of them" % (role, seat, why))
    if not into_main:
        checks = ci_problems(a.repo, sha, token, base, label="checks")
        print("; ".join(checks) or "checks: ok")
        problems.extend(checks)
    if risky_final:
        if not provs:
            problems.append("builder provider unknown: add 'Builder provider:' to the PR body")
        else:
            for role in GATE_ROLES:
                passes = role_passes.get(role, [])
                left = unchecked_companies(passes, provs)
                if passes and left:
                    problems.append("risky (%s): at least one passing reviewer must be from a different company than the "
                                    "builder, or a human. Not covered yet: what %s built" % (role, " and ".join(left)))
    short = any(p.startswith((role + ":", "risky (%s)" % role)) for p in problems for role in required_roles)
    problems.extend(why for why, had_fail in unsure if had_fail or short)
    if into_main:
        needed = phones_needed(files, from_section)
        phones = phone_problems(a.repo, pull, a.pr, token, needed)
        print("phones: %s" % ("; ".join(phones) or ("both passed" if needed else "not needed for this change")))
        problems.extend("phones: " + p for p in phones)
        if any(f.startswith(".github/workflows/") for f in files):
            print("workflows: this PR changes them, so read that part of the diff before you trust a green check")
    if is_speed_fix(a.repo, pull, token):
        live = live_proof_line(pull)
        if live:
            speed = live_proof_problems(a.repo, a.pr, pull, live, token)
        else:
            speed = speed_proof_problems(comments, sha, base_commits(a.repo, pull, token))
        speed += ci_problems(a.repo, sha, token, base)
        proven = ("live proof line and CI ok. Nothing was timed: open the decision link and check that it covers this job. The "
                  "speed-fix issue stays open until its live number is under budget" if live else "benchmark proof and CI ok")
        print("speed-fix: %s" % (proven if not speed else "; ".join(speed)))
        problems.extend(speed)
    if into_main:  # everything above has to be about one commit
        now = get_pull(a.repo, a.pr, token)
        if now["head"]["sha"].lower() != sha or (now.get("base") or {}).get("ref") != base:
            raise Refused("PR #%d changed while the gate was reading it. Run the gate again." % a.pr)
    return sha, into_main, problems


def do_gate(a, token):
    """Read-only. Says whether the current head has what a merge needs, and what the gate can't see."""
    _, into_main, problems = read_gate(a, token)
    if problems:
        print("Gate: not ready")
        for p in problems:
            print("- " + p)
        return 1
    if into_main:
        print("Gate: role results are ready on this head, and the simulated phones passed if it needs them.")
        print("Check these by hand before you merge:")
        print("- Every required CI check is green on this head. The gate reads only the phone checks.")
        print("- The files changed are the ones expected, and the diff does what the PR says.")
        print("- Every pass is from a session of its own. The gate sees only seat names, and the account each was posted from.")
        print("- For a section: open the plan-check link. The plan passed its check, and it matches what was built. "
              "The gate sees only that a seat recorded it.")
        print("- For a PR that changes phone-journeys.yml: the phone-check says what was checked, and it fits the diff.")
        print("- For a section: the phone run covers its main paths, with a signal and with none.")
    else:
        print("Gate: ready. The checks are green on this head, and a PR into a section branch needs no review.")
    return 0


def main(argv=None):
    p = argparse.ArgumentParser(description="Post a lease or a tip-bound role result on a Questing PR, or check a tip.")
    p.add_argument("action", choices=("lease", "result", "gate", "network"))
    p.add_argument("--pr", type=int, help="required, except for network, where it answers the asks to your seat there if the "
                   "connection is not secure")
    p.add_argument("--role", choices=ROLES)
    p.add_argument("--sha", help="full 40-character head SHA you worked on")
    p.add_argument("--seat", help="your seat name, one per agent or person, like claude-2 or brother")
    p.add_argument("--provider", choices=PROVIDERS, help="claude, gpt, grok, human or openrouter")
    p.add_argument("--model", help="the model you used, in full, like claude-fable-5-2. A final check needs a top model. "
                   "Use 'human' if you are a person")
    p.add_argument("--proof", choices=("own", "setting"),
                   help="how the model is confirmed. own: this run's record. setting: GPT's or Grok's owner setting")
    p.add_argument("--final", action="store_true", help="this is the full check of a PR into main. A critic, shield or probe pass there needs it")
    p.add_argument("--verdict", choices=VERDICTS, help="required for result")
    p.add_argument("--file", help="markdown file with the findings, added under the result")
    p.add_argument("--notes", help="short findings text, if there is no file")
    p.add_argument("--repo", default=DEFAULT_REPO)
    p.add_argument("--dry-run", action="store_true", help="check and print, post nothing")
    p.add_argument("--no-settle", action="store_true", help="skip the short wait after a lease (tests only)")
    a = p.parse_args(argv)
    if a.pr is None and a.action != "network":
        p.error("the following arguments are required: --pr")
    try:
        token = get_token()
        if a.action == "network" and a.pr is None:
            return do_network(a, token)
        if a.action == "gate":
            if not token:
                raise Refused("No GitHub token found (GH_TOKEN or gh login).")
            return do_gate(a, token)
        if a.action == "network":
            if not a.sha or not a.seat or not a.provider:
                raise Refused("network with --pr also needs --sha, --seat and --provider. Nothing was posted.")
        elif not a.role or not a.sha or not a.seat or not a.provider:
            raise Refused("--role, --sha, --seat and --provider are required. Nothing was posted.")
        a.sha = a.sha.lower()
        a.seat = a.seat.lower()
        if not SHA_RE.match(a.sha):
            raise Refused("--sha must be the full 40-character commit SHA. Nothing was posted.")
        wrong = seat_problem(a.seat, a.provider)
        if wrong:
            raise Refused("--seat and --provider don't fit: %s. Nothing was posted." % wrong)
        if a.model:
            a.model = a.model.strip().lower()
        if a.action == "result" and not a.verdict:
            raise Refused("--verdict pass or fail is required for a result. Nothing was posted.")
        if not token and not a.dry_run:
            raise Refused("No GitHub token found (GH_TOKEN or gh login). Nothing was posted.")
        if a.action == "network":
            return do_network(a, token)
        return do_lease(a, token) if a.action == "lease" else do_result(a, token)
    except Refused as err:
        print("Refused: %s" % err, file=sys.stderr)
        return 1
    except (OSError, http.client.HTTPException) as err:
        print("Refused: %s. Nothing was posted." % (err or type(err).__name__), file=sys.stderr)
        return 1
    except UNREADABLE as err:  # do_lease and post_comment report what goes wrong once something is on the PR
        print("Refused: something in the PR or in GitHub's answers could not be read (%s: %s). Nothing was posted."
              % (type(err).__name__, err), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

"""Offline tests for post_result.py. Run: python3 tools/post-result/test_post_result.py"""
import contextlib
import importlib.util
import io
import itertools
import json
import os
import re
import subprocess
import tempfile
import textwrap
import time
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("post_result", os.path.join(HERE, "post_result.py"))
pr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pr)
REAL_API, REAL_GIT_TRUST = pr.api, pr.check_git_trust  # most tests here put a fake in their place

HEAD = "a" * 40
OLD = "b" * 40
# What each company builds on in these tests. None of them is a top model.
BUILT_ON = {"claude": "claude-opus-5-6", "gpt": "gpt-6", "grok": "grok-4.7", "human": "human",
            "openrouter": "moonshotai/kimi-k3.1-pro"}
BODY = "Part 1 of 1.\nBuilder seat: claude-2\nBuilder provider: claude\nBuilder model: sonnet\nRisky: no"


def now_iso(minutes_ago=0):
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


class FixedClock(datetime):
    """The real datetime, stopped at noon."""

    @classmethod
    def now(cls, tz=None):
        return cls(2026, 12, 27, 12, 0, 0, tzinfo=tz)


def clock(before_noon):
    """GitHub's time, this many minutes before noon on the fixed clock. Half minutes are fine."""
    return (FixedClock.now(timezone.utc) - timedelta(minutes=before_noon)).strftime("%Y-%m-%dT%H:%M:%SZ")


SECOND = 1 / 60
# How long before noon a lease was taken, how long before noon its seat wrote each note in list order, and whether the
# lease is live at noon.
LEASE_LIVES = (
    ("one note hours later", 290, [2], False),
    ("a second note soon after the late one", 290, [20, 2], False),
    ("a note every 25 minutes for two hours", 120, [95, 70, 45, 20], True),
    ("two notes in the wrong order in the list", 50, [5, 28], True),
    ("one gap in a row of notes, in the wrong order", 100, [5, 25, 75], False),
    ("a gap of exactly 30 minutes, then a note", 45, [15], True),
    ("a gap of one second more, then a note", 45 + SECOND, [15], False),
    ("exactly 30 minutes and no note", 30, [], True),
    ("one second more and no note", 30 + SECOND, [], False),
    ("a last note exactly 30 minutes ago", 50, [30], True),
    ("a last note one second longer ago", 50, [30 + SECOND], False),
    ("a note from before the lease", 40, [50], False),
)


SUITE = 7  # the group GitHub puts one run's checks in


def phone_run(suite=SUITE, status="completed", branch="work", home=1, number=24, base="main", at="10:00:03"):
    """One run of phone-journeys.yml, with the title that the workflow gives it. The PR in these tests opened at 10:00:00."""
    return {"id": suite, "check_suite_id": suite, "status": status, "created_at": "2026-12-27T%sZ" % at,
            "display_title": pr.PHONE_RUN_TITLE % (number, base), "head_branch": branch, "head_repository": {"id": home}}


def other_pr(opened, closed=None, head=None, number=20):
    """Another PR from the same branch."""
    return {"number": number, "head": {"sha": head or HEAD}, "created_at": "2026-12-27T%sZ" % opened,
            "closed_at": closed and "2026-12-27T%sZ" % closed}


def web_answer(raw, status=200, date=None):
    """What urlopen gives back."""
    answer = io.BytesIO(raw)
    answer.status, answer.headers = status, {"Date": date} if date else {}
    return answer


def safe_above(test, root):
    """For this test, every folder above root belongs to root, only root can change it, and it is in no repo. So a test about
    who to trust says the same on every computer. root: a real path, with no links in it."""
    above, real, there = [os.path.dirname(root)], os.lstat, os.path.lexists
    while os.path.dirname(above[-1]) != above[-1]:
        above.append(os.path.dirname(above[-1]))
    repos = [os.path.join(folder, ".git") for folder in above]

    def lstat(path, **kw):
        return os.stat_result((0o40755, 1, 1, 2, 0, 0, 0, 0, 0, 0)) if path in above else real(path, **kw)
    for part, stand_in in ((os, ("lstat", lstat)), (os.path, ("lexists", lambda path: path not in repos and there(path)))):
        patch = mock.patch.object(part, *stand_in)
        patch.start()
        test.addCleanup(patch.stop)


def as_sent(comments):
    """These comments with everything that GitHub always sends. A test names only what it is about."""
    return [dict({"created_at": now_iso(), "author_association": "NONE"}, **c) for c in comments]


class FakeGitHub:
    def __init__(self, head=HEAD, state="open", merged=False, comments=None, race=None,
                 body=BODY, issues=None, issue_comments=None,
                 base="main", files=None, paused_issues=None, labels=None, checks=None, branch="work"):
        self.branch = branch
        self.labels = labels or []
        self.checks = checks
        self.phone_runs = [phone_run()]
        self.events, self.other_prs = [], []
        self.timeline = []  # the PR's own history, read only when GraphQL is refused
        self.parts, self.subs = {}, {}  # merged part PRs by the branch they went into, and sub-issues by their parent
        self.merged_prs = {}  # other PRs by their number. Every issue's history shows them all
        self.part_links = {}  # the jobs GitHub links to a part PR, by its number
        self.base = base
        self.files = files or []
        self.paused_issues = paused_issues or []
        self.head, self.state, self.merged = head, state, merged
        self.body = body
        self.issues = issues or {}
        self.issue_comments = issue_comments or {}
        self.comments = list(comments or [])
        self.posted = []
        self.race = race
        self.next_id = 1000

    def graphql_links(self):
        """Job issues GitHub links to the PR. Default: issue #12 when the test defines it, else issue #1."""
        if hasattr(self, "links"):
            return self.links
        return [12] if 12 in self.issues else [1]

    @staticmethod
    def page(items, path):
        """The page of 100 that the path asks for."""
        end = 100 * int(re.search(r"&page=(\d+)$", path).group(1))
        return list(items[end - 100:end])

    def __call__(self, method, path, token, body=None):
        if method == "POST" and path == "/graphql":
            asked = body["variables"]["pr"]
            links = self.graphql_links() if asked == 24 else self.part_links.get(asked, [])
            if isinstance(links, Exception):
                raise links
            if links == "malformed":
                return {"data": {"repository": None}}
            repo = pr.DEFAULT_REPO
            nodes = [{"number": n, "repository": {"nameWithOwner": repo}} for n in links]
            return {"data": {"repository": {"pullRequest": {
                "closingIssuesReferences": {"nodes": nodes, "pageInfo": {"hasNextPage": False}},
                "timelineItems": {"nodes": [], "pageInfo": {"hasNextPage": False}}}}}}
        if method == "GET" and "labels=pause-all" in path:
            return [{"number": n} for n in self.paused_issues]
        if method == "GET" and "/files" in path:
            # A moved file is written as (new place, old place).
            files = [{"filename": f} if isinstance(f, str) else {"filename": f[0], "previous_filename": f[1]} for f in self.files]
            return files if "page=1" in path else []
        if method == "GET" and "/compare/" in path:
            return {"merge_base_commit": {"sha": getattr(self, "merge_base", "b" * 40)}}
        if method == "GET" and "/pulls?state=all&head=a%%3A%s&" % self.branch.replace("/", "%2F") in path:
            return [other_pr("10:00:00", number=24)] + self.other_prs
        if method == "GET" and re.search(r"/issues/24/events\?per_page=100&page=1$", path):
            return list(self.events)
        if method == "GET" and "/pulls?state=closed&base=" in path:
            branch = path.split("&base=")[1].split("&")[0].replace("%2F", "/")
            return self.page(self.parts.get(branch, []), path)
        if method == "GET" and "/sub_issues?" in path:
            subs = self.subs.get(int(path.split("/issues/")[1].split("/")[0]), [])
            if isinstance(subs, Exception):
                raise subs
            return self.page(subs, path)
        if method == "GET" and "/issues/24/timeline?" in path:
            return self.page(self.timeline, path)
        if method == "GET" and re.search(r"/issues/(?!24/)\d+/timeline\?", path):
            return self.page([{"event": "labeled"}] + [{"event": "cross-referenced", "source": {"issue": {
                "number": n, "body": other["body"], "pull_request": {}, "repository": {"full_name": other["home"]}}}}
                for n, other in self.merged_prs.items()], path)
        if method == "GET" and path.rsplit("/pulls/", 1)[-1] in map(str, self.merged_prs):
            return self.merged_prs[int(path.rsplit("/", 1)[1])]
        if method == "GET" and "/pulls/24/commits?" in path:
            return self.page([{"commit": {"message": m}} for m in getattr(self, "messages", ["Do it"])], path)
        if method == "GET" and "/pulls/" in path:
            return {"head": {"sha": self.head, "ref": self.branch, "label": "a:" + self.branch, "repo": {"id": 1}},
                    "created_at": "2026-12-27T10:00:00Z", "state": self.state, "merged": self.merged,
                    "body": self.body, "title": getattr(self, "title", "A change"),
                    "base": {"ref": self.base, "sha": getattr(self, "base_sha", "b" * 40)},
                    "changed_files": len(self.files), "labels": [{"name": n} for n in self.labels]}
        if method == "GET" and path.endswith("/commits/" + self.head):  # an ordinary commit, not a merge
            return {"parents": [{"sha": "e" * 40}]}
        if method == "GET" and "/check-runs" in path:
            return {"total_count": len(self.checks or []), "check_runs": list(self.checks or [])}
        if method == "GET" and "/actions/workflows/phone-journeys.yml/runs?head_sha=%s&event=pull_request&" % self.head in path:
            return {"total_count": len(self.phone_runs), "workflow_runs": [dict(r, head_branch=self.branch) if r["head_branch"] == "work" else r
                                                                               for r in self.phone_runs]}
        if method == "GET" and "/issues/" in path and "/comments" not in path:
            num = int(path.rsplit("/", 1)[1])
            if num in self.issues:
                return dict({"number": num}, **self.issues[num])
            if num == 1 and 12 not in self.issues:
                return {"number": 1, "body": self.body, "labels": [], "author_association": "OWNER"}
            raise pr.Refused("404")
        if method == "GET" and "/comments" in path:
            num = int(path.split("/issues/")[1].split("/")[0])
            if num != 24 and num in self.issue_comments:
                return as_sent(self.issue_comments[num]) if "page=1" in path else []
            if num == 1 and 12 not in self.issues and num not in self.issue_comments:
                return as_sent([{"id": 1, "body": self.body, "author_association": "OWNER"}]) if "page=1" in path else []
            return as_sent(self.comments) if "page=1" in path else []
        if method == "POST" and "/comments" in path:
            self.next_id += 1
            c = {"id": self.next_id, "body": body["body"], "created_at": now_iso(), "author_association": "OWNER"}
            self.comments.append(c)
            self.posted.append(c)
            if self.race and "questing-lease" in body["body"]:
                self.comments.append({"id": c["id"] - 1, "body": self.race, "created_at": now_iso(),
                                      "author_association": "OWNER"})
            return c
        raise AssertionError("unexpected call %s %s" % (method, path))



def graphql_response(closing=(), timeline=()):
    repo = {"nameWithOwner": pr.DEFAULT_REPO}
    def issue(n, repo_name=None):
        return {"number": n, "repository": {"nameWithOwner": repo_name or pr.DEFAULT_REPO}}
    nodes = []
    for item in timeline:
        nodes.append(item)
    return {"data": {"repository": {"pullRequest": {
        "closingIssuesReferences": {"nodes": [issue(*c) if isinstance(c, tuple) else issue(c) for c in closing],
                                    "pageInfo": {"hasNextPage": False}},
        "timelineItems": {"nodes": nodes, "pageInfo": {"hasNextPage": False}}}}}}


def run(fake, *args):
    pr.api = fake
    pr.get_token = lambda: "test-token"
    pr.check_git_trust = lambda repo: None  # test_network.py tests it
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = pr.main(list(args) + ["--no-settle"])
    return code, out.getvalue(), err.getvalue()


def lease_comment(cid, role, sha, seat, provider="claude", minutes_ago=0, assoc="OWNER"):
    return {"id": cid, "body": pr.build_lease(role, sha, seat, provider, 24, False),
            "created_at": now_iso(minutes_ago), "author_association": assoc}


class FakeGitHubMain(FakeGitHub):
    pass


# What a final probe pass has to say.
PROBE_NOTES = """Full checks: npm test, lint and build, all green.
Path: opened Post, chose Help, sent it, went back.
Errors tried: empty town, no signal.
Not tested: the iPhone app."""


def top_model(seat, provider):
    """A model whose final pass counts for this seat."""
    models = pr.FINAL_MODELS.get(provider) or ("other-model",)
    return next((m for m in models if seat == "openrouter-" + m.split("/")[0]), models[0])


def result_comment(cid, role, sha, seat, provider, verdict, model=None, final=True, assoc="OWNER", notes=None):
    model = model or top_model(seat, provider)
    if notes is None:
        notes = PROBE_NOTES if role == "probe" else ""
    return {"id": cid, "body": pr.build_result(role, sha, seat, provider, verdict, notes, 24, model, final),
            "created_at": now_iso(), "author_association": assoc}


def with_lease(fake, role, seat, provider):
    fake.comments.append(lease_comment(900 + len(fake.comments), role, HEAD, seat, provider))
    return fake


def L(role, seat, provider, sha=HEAD, model=None, proof="own"):
    args = ["lease", "--pr", "24", "--role", role, "--sha", sha, "--seat", seat, "--provider", provider]
    if role in pr.FINAL_ROLES:
        args += ["--model", model or top_model(seat, provider), "--proof", proof]
    return args


def R(role, seat, provider, verdict, sha=HEAD, model=None, final=True):
    """A result. A critic, shield or probe pass is the full, final kind unless a test says otherwise."""
    full = ["--final"] + ["--notes", PROBE_NOTES] * (role == "probe")
    return ["result", "--pr", "24", "--role", role, "--sha", sha, "--seat", seat, "--provider", provider,
            "--verdict", verdict, "--model", model or top_model(seat, provider)] + full * (final and verdict == "pass" and role in pr.FINAL_ROLES)



class ExplicitGraphQL(FakeGitHub):
    def __init__(self, response, **kw):
        super().__init__(**kw)
        self.response = response

    def __call__(self, method, path, token, body=None):
        if method == "POST" and path == "/graphql" and self.response is not None:
            return self.response
        return super().__call__(method, path, token, body)

class Tests(unittest.TestCase):
    def test_short_sha_refused(self):
        fake = FakeGitHub()
        code, _, err = run(fake, *L("probe", "grok", "grok", sha="abc123"))
        self.assertEqual(code, 1)
        self.assertIn("full 40-character", err)
        self.assertEqual(fake.posted, [])

    def test_bad_seat_refused(self):
        fake = FakeGitHub()
        code, _, err = run(fake, *L("probe", "Bad Seat", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("--seat", err)

    def test_lease_on_current_head_posts_seat_and_provider(self):
        fake = FakeGitHub()
        code, out, _ = run(fake, *L("probe", "brother", "human"))
        self.assertEqual(code, 0)
        self.assertIn("Lease won", out)
        self.assertIn("Seat: brother", fake.posted[0]["body"])
        self.assertIn("Provider: human", fake.posted[0]["body"])

    def test_lease_on_old_sha_refused(self):
        fake = FakeGitHub()
        code, _, err = run(fake, *L("probe", "grok", "grok", sha=OLD))
        self.assertEqual(code, 1)
        self.assertIn("not the head", err)
        self.assertEqual(fake.posted, [])

    def test_second_seat_skips_held_lease(self):
        fake = FakeGitHub(comments=[lease_comment(5, "probe", HEAD, "grok", "grok")])
        code, _, err = run(fake, *L("probe", "claude-3", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("already held", err)
        self.assertEqual(fake.posted, [])

    def test_race_earlier_lease_wins(self):
        fake = FakeGitHub(race=pr.build_lease("probe", HEAD, "grok", "grok", 24, False))
        code, _, err = run(fake, *L("probe", "claude-3", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("Lease lost", err)

    def test_other_role_lease_does_not_block(self):
        fake = FakeGitHub(comments=[lease_comment(5, "shield", HEAD, "grok", "grok")])
        code, _, _ = run(fake, *L("probe", "claude-3", "claude"))
        self.assertEqual(code, 0)

    def test_result_posts_when_head_matches(self):
        fake = FakeGitHub(comments=[lease_comment(5, "critic", HEAD, "grok", "grok")])
        with_lease(fake, "critic", "grok", "grok")
        code, out, _ = run(fake, *(R("critic", "grok", "grok", "pass") + ["--notes", "Looks right."]))
        self.assertEqual(code, 0)
        body = fake.posted[0]["body"]
        self.assertIn("Verdict: pass", body)
        self.assertIn("Head: " + HEAD, body)
        self.assertIn("Seat: grok", body)
        self.assertIn("Provider: grok", body)

    def test_result_refused_when_head_moved(self):
        fake = FakeGitHub()
        code, _, err = run(fake, *R("critic", "grok", "grok", "pass", sha=OLD))
        self.assertEqual(code, 1)
        self.assertIn("not the head", err)
        self.assertEqual(fake.posted, [])

    def test_result_refused_if_other_seat_holds_lease(self):
        fake = FakeGitHub(comments=[lease_comment(5, "critic", HEAD, "grok", "grok")])
        code, _, err = run(fake, *R("critic", "gpt", "gpt", "pass"))
        self.assertEqual(code, 1)
        self.assertIn("held by grok", err)
        self.assertEqual(fake.posted, [])

    def test_builder_seat_cannot_check_own_pr(self):
        fake = FakeGitHub()
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        code, _, err = run(fake, *R("probe", "claude-2", "claude", "pass"))
        self.assertEqual(code, 1)
        self.assertEqual(fake.posted, [])

    def test_same_provider_other_seat_can_check_normal_pr(self):
        fake = FakeGitHub()
        code, _, _ = run(fake, *L("shield", "claude-3", "claude"))
        self.assertEqual(code, 0)

    def test_builder_from_linked_issue_claim(self):
        fake = FakeGitHub(body="Part 1 of 2. Handoff note: #12\nRisky: no",
                          issues={12: {"labels": [{"name": "claimed"}], "body": ""}},
                          issue_comments={12: [{"id": 1, "body": "[duet] Claim\nBuilder seat: duet\nBuilder provider: claude\nBuilder model: claude-opus-5-6", "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("probe", "duet", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("linked issue claim", err)
        code, _, _ = run(fake, *L("probe", "grok", "grok"))
        self.assertEqual(code, 0)

    def test_builder_from_owner_label(self):
        fake = FakeGitHub(body="Fixes #12", issues={12: {"labels": [{"name": "orch:grok"}]}})
        code, _, err = run(fake, *L("probe", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)

    def test_unknown_builder_refuses_check_role(self):
        fake = FakeGitHub(body="No builder named here")
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)

    def test_builder_may_post_fix_round(self):
        fake = FakeGitHub()
        code, _, _ = run(fake, *R("fix-round", "claude-2", "claude", "pass"))
        self.assertEqual(code, 0)

    def test_risky_allows_two_checker_seats(self):
        body = "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6\nRisky: yes"
        fake = FakeGitHubMain(body=body)
        code, _, _ = run(fake, *L("shield", "claude-3", "claude"))
        self.assertEqual(code, 0)
        code, _, _ = run(fake, *L("shield", "grok", "grok"))
        self.assertEqual(code, 0)
        code, _, err = run(fake, *L("shield", "brother", "human"))
        self.assertEqual(code, 1)
        self.assertIn("already held", err)
        with_lease(fake, "shield", "claude-3", "claude")
        with_lease(fake, "shield", "grok", "grok")
        code, _, _ = run(fake, *R("shield", "claude-3", "claude", "pass"))
        self.assertEqual(code, 0)
        code, _, _ = run(fake, *R("shield", "grok", "grok", "pass"))
        self.assertEqual(code, 0)

    def test_closed_pr_refused(self):
        fake = FakeGitHub(state="closed", merged=True)
        code, _, err = run(fake, *L("probe", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("not open", err)

    def test_dry_run_posts_nothing(self):
        fake = FakeGitHub()
        with_lease(fake, "probe", "grok", "grok")
        code, out, _ = run(fake, *(R("probe", "grok", "grok", "fail") + ["--dry-run"]))
        self.assertEqual(code, 0)
        self.assertIn("Dry run", out)
        self.assertEqual(fake.posted, [])

    def gate(self, comments, body):
        return run(FakeGitHubMain(comments=comments, body=body), "gate", "--pr", "24")

    def test_gate_normal_ready(self):
        cs = [result_comment(1, "critic", HEAD, "dot", "gpt", "pass"),
              result_comment(2, "shield", HEAD, "claude-3", "claude", "pass"),
              result_comment(3, "probe", HEAD, "brother", "human", "pass")]
        code, out, _ = self.gate(cs, BODY)
        self.assertEqual(code, 0, out)
        self.assertIn("Gate: role results are ready", out)

    def test_gate_risky_same_provider_not_enough(self):
        body = "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6\nRisky: yes"
        cs = []
        i = 1
        for role in ("critic", "shield", "probe"):
            for seat in ("claude-3", "claude-4"):
                cs.append(result_comment(i, role, HEAD, seat, "claude", "pass"))
                i += 1
        code, out, _ = self.gate(cs, body)
        self.assertEqual(code, 1)
        self.assertIn("different company than the builder, or a human", out)

    def test_gate_risky_counts_each_seat_once(self):
        body = "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6\nRisky: yes"
        repeats, i = [], 1
        for role in ("critic", "shield", "probe"):
            for _ in range(2):
                repeats.append(result_comment(i, role, HEAD, "grok", "grok", "pass"))
                i += 1
        code, out, _ = self.gate(repeats, body)
        self.assertEqual(code, 1)
        for role in ("critic", "shield", "probe"):
            self.assertIn("%s: needs 2 pass, has 1" % role, out)

        second = [result_comment(i + n, role, HEAD, "claude-3", "claude", "pass")
                  for n, role in enumerate(("critic", "shield", "probe"))]
        code, out, _ = self.gate(repeats + second, body)
        self.assertEqual(code, 0, out)

    def test_repeated_pass_leaves_room_for_second_seat(self):
        body = "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6\nRisky: yes"
        roles = ("critic", "shield", "probe")
        fake = FakeGitHubMain(body=body)
        for role in roles:
            for _ in range(2):
                fake.comments.append(result_comment(100 + len(fake.comments), role, HEAD, "grok", "grok", "pass"))
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 1, out)

        for role in roles:
            code, _, err = run(fake, *L(role, "dot", "gpt"))
            self.assertEqual(code, 0, err)
            code, _, err = run(fake, *(R(role, "dot", "gpt", "pass") + ["--final", "--notes", PROBE_NOTES]))
            self.assertEqual(code, 0, err)
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 0, out)

        code, _, err = run(fake, *L("critic", "brother", "human"))
        self.assertEqual(code, 1, err)
        # Even a lease taken before the pair finished cannot post a third result.
        with_lease(fake, "critic", "brother", "human")
        code, _, err = run(fake, *R("critic", "brother", "human", "pass"))
        self.assertEqual(code, 1)
        self.assertIn("already has 2 critic result(s)", err)

    def test_repair_incomplete_risky_pairs(self):
        # Two passes from the builder's own company, or a second one that is not final: one more reviewer can finish it.
        for company, final in (("claude", True), ("grok", False), ("claude", False)):
            for age in (0, 31):
                if not final and age == 0:
                    continue  # the second seat still holds its lease, and can post again with --final itself
                with self.subTest(company=company, final=final, age=age):
                    fake = FakeGitHub(body="Builder seat: duet\nBuilder provider: claude\nBuilder model: claude-opus-5-6\nRisky: yes")
                    for role in pr.GATE_ROLES:
                        for seat, provider in (("duet-2", "claude"), ("grok" if company == "grok" else "duet-3", company)):
                            fake.comments.append(lease_comment(len(fake.comments) + 1, role, HEAD, seat, provider, age))
                            fake.comments.append(result_comment(len(fake.comments) + 1, role, HEAD, seat,
                                                                provider, "pass", final=final or seat == "duet-2"))
                    self.assertEqual(run(fake, "gate", "--pr", "24")[0], 1)
                    for role in pr.GATE_ROLES:
                        if final:
                            self.assertEqual(run(fake, *L(role, "duet-4", "claude"))[0], 1)
                        code, _, err = run(fake, *L(role, "dot", "gpt"))
                        self.assertEqual(code, 0, err)
                        self.assertEqual(run(fake, *L(role, "fourth", "human"))[0], 1)
                        if not final:
                            self.assertEqual(run(fake, *R(role, "dot", "gpt", "pass", final=False))[0], 1)
                        code, _, err = run(fake, *R(role, "dot", "gpt", "pass"))
                        self.assertEqual(code, 0, err)
                        self.assertEqual(run(fake, *L(role, "fourth", "human"))[0], 1)
                    code, out, _ = run(fake, "gate", "--pr", "24")
                    self.assertEqual(code, 0, out)

    def test_repair_lease_loses_to_earlier_qualified_checker(self):
        comments = [result_comment(i, "critic", HEAD, seat, "claude", "pass")
                    for i, seat in enumerate(("duet-2", "duet-3"), 1)]
        race = pr.build_lease("critic", HEAD, "grok", "grok", 24, True)
        fake = FakeGitHub(body="Builder seat: duet\nBuilder provider: claude\nBuilder model: claude-opus-5-6\nRisky: yes",
                          comments=comments, race=race)
        code, _, err = run(fake, *L("critic", "dot", "gpt"))
        self.assertEqual(code, 1)
        self.assertIn("Lease lost", err)
        self.assertEqual(run(fake, *R("critic", "dot", "gpt", "pass"), "--final")[0], 1)
        self.assertEqual(run(fake, *R("critic", "grok", "grok", "pass"), "--final")[0], 0)

    def test_risky_failure_cannot_be_displaced(self):
        fake = FakeGitHub(body="Builder seat: duet\nBuilder provider: claude\nBuilder model: claude-opus-5-6\nRisky: yes")
        for role in pr.GATE_ROLES:
            for seat in ("duet-2", "duet-3"):
                fake.comments.append(result_comment(len(fake.comments) + 1, role, HEAD, seat, "claude", "pass"))
        self.assertEqual(run(fake, *L("critic", "dot", "gpt"))[0], 0)
        self.assertEqual(run(fake, *R("critic", "dot", "gpt", "fail"))[0], 0)
        self.assertEqual(run(fake, *L("critic", "fourth", "human"))[0], 1)
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("critic: fail by dot", out)

    def test_gate_risky_with_human_ready(self):
        body = "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6\nRisky: yes"
        cs = []
        i = 1
        for role in ("critic", "shield", "probe"):
            cs.append(result_comment(i, role, HEAD, "claude-3", "claude", "pass"))
            cs.append(result_comment(i + 1, role, HEAD, "brother", "human", "pass"))
            i += 2
        code, out, _ = self.gate(cs, body)
        self.assertEqual(code, 0, out)

    def test_gate_ignores_builder_result_and_old_sha(self):
        cs = [result_comment(1, "critic", HEAD, "claude-2", "claude", "pass"),
              result_comment(2, "shield", OLD, "grok", "grok", "pass"),
              result_comment(3, "shield", HEAD, "grok", "grok", "pass"),
              result_comment(4, "probe", HEAD, "grok", "grok", "fail")]
        code, out, _ = self.gate(cs, BODY)
        self.assertEqual(code, 1)
        self.assertIn("critic: needs 1 pass, has 0", out)
        self.assertIn("probe: fail by grok", out)

    def test_result_needs_model(self):
        fake = FakeGitHub()
        code, _, err = run(fake, "result", "--pr", "24", "--role", "probe", "--sha", HEAD,
                           "--seat", "grok", "--provider", "grok", "--verdict", "pass")
        self.assertEqual(code, 1)
        self.assertIn("--model is required", err)

    def test_result_names_model_and_final(self):
        fake = FakeGitHub()
        with_lease(fake, "probe", "grok", "grok")
        code, _, _ = run(fake, *(R("probe", "grok", "grok", "pass", model="Grok-4.7") + ["--final", "--notes", PROBE_NOTES]))
        self.assertEqual(code, 0)
        self.assertIn("Model: grok-4.7", fake.posted[0]["body"])
        self.assertIn("Final: yes", fake.posted[0]["body"])

    # Each way a final probe can leave a line out, and the line that is then named.
    THIN = {
        "nothing but a claim": ("Ran two test files. All good.", "Full checks, Path, Errors tried, Not tested"),
        "one line missing": (PROBE_NOTES.replace("Path: ", "I used "), "Path"),
        "empty, so the next line is not its answer": (PROBE_NOTES.replace("empty town, no signal.", ""), "Errors tried"),
        "answer on the line below": (PROBE_NOTES.replace("Path: ", "Path:\n- "), "Path"),
        "only marks": (PROBE_NOTES.replace("the iPhone app.", "**--**"), "Not tested"),
        "no reason given": (PROBE_NOTES.replace("empty town, no signal.", "N/A."), "Errors tried"),
        "the example not filled in": (PROBE_NOTES.replace("npm test, lint and build, all green.", "<what you ran>"),
                                      "Full checks"),
        **{"answer after a hidden line break %r" % end: (PROBE_NOTES.replace("Path: ", "Path:" + end), "Path")
           for end in ("\r", "\v", "\f", "\u2028")},
        "still to do": (PROBE_NOTES.replace("the iPhone app.", "TBD"), "Not tested"),
        **{"not tested, answered " + bare: (PROBE_NOTES.replace("the iPhone app.", bare), "Not tested")
           for bare in ("none", "N/A.", "not applicable", "not run", "not tested", "skipped")},
    }

    def test_final_probe_that_leaves_a_line_out_is_not_posted(self):
        for name, (notes, missing) in self.THIN.items():
            for extra in ([], ["--dry-run"]):
                with self.subTest(name, extra=extra):
                    fake = with_lease(FakeGitHub(), "probe", "grok", "grok")
                    code, _, err = run(fake, *(R("probe", "grok", "grok", "pass") + ["--final", "--notes", notes] + extra))
                    self.assertEqual((code, fake.posted), (1, []))
                    self.assertIn("same line: %s:. If" % missing.replace(",", ":,"), err)

    def test_final_probe_with_every_line_is_posted(self):
        for notes in (PROBE_NOTES, PROBE_NOTES.replace("\n", "\r\n"), PROBE_NOTES.lower(),
                      "- " + PROBE_NOTES.replace("\n", "\n- "),
                      PROBE_NOTES.replace("Path:", "**Path:**").replace("Not tested:", "**Not tested**:"),
                      PROBE_NOTES.replace("the iPhone app.", "nothing"),
                      PROBE_NOTES.replace("empty town, no signal.", "<empty title>, <wrong code>"),
                      *(re.sub(r"^([^:\n]+):", shape, PROBE_NOTES, flags=re.M)
                        for shape in (r"`\1:`", r"- `\1`:", r"1. \1:", r"2) **\1:**", r"### \1:", r"+ \1:", r"_\1:_")),
                      PROBE_NOTES.replace("opened Post, chose Help, sent it, went back.", "none, only rules text changed")):
            with self.subTest(notes):
                fake = with_lease(FakeGitHub(), "probe", "grok", "grok")
                code, _, err = run(fake, *(R("probe", "grok", "grok", "pass") + ["--final", "--notes", notes]))
                self.assertEqual((code, len(fake.posted)), (0, 1), err)

    def test_an_answer_nobody_can_see_does_not_count(self):
        body = result_comment(1, "probe", HEAD, "dot", "gpt", "pass", final=True)["body"]  # posted without the script
        self.assertEqual(pr.left_out("probe", body), [])
        for hidden in ("<!-- the iPhone app -->", "<!-- the iPhone app"):
            self.assertEqual(pr.left_out("probe", body.replace("the iPhone app.", hidden)), ["Not tested"])

    def test_lines_in_a_hidden_comment_over_several_lines_do_not_count(self):
        every = ["Full checks", "Path", "Errors tried", "Not tested"]
        for hidden in ("<!--\n%s\n-->", "All good. <!-- to do:\n%s -->", "<!--\n%s", "<!--\r\n%s\r\n-->"):
            with self.subTest(hidden):
                by_hand = "Verdict: pass\nFinal: yes\n" + hidden % PROBE_NOTES  # the script itself would show the comment
                self.assertEqual(pr.left_out("probe", by_hand), every)
        seen = "Verdict: pass\nFinal: yes\n<!-- a note\nfor later -->\n" + PROBE_NOTES
        self.assertEqual(pr.left_out("probe", seen), [])
        for end in ("\n", "\r\n", "\r"):  # the answer after the comment is not on the same line as its label
            split = seen.replace("Path: ", "Path: <!-- a note%s-->" % end)
            self.assertEqual(pr.left_out("probe", split), ["Path"])
        self.assertEqual(pr.left_out("probe", seen.replace("Path: ", "Path: <!-- a note -->")), [])

    def test_a_very_long_line_is_read_quickly(self):
        many = 60000
        for line in ("*" * many, " " * many, "#" * many + "Path", "1." + "*" * many, "9" * many, "Path" + "*" * many,
                     "Path: " + "<>" * many, "Path: " + "<" * many, "Path: " + ">" * many + "x", "Path: " + "<_" * many + "x",
                     "<!--" * many, "Path: " + "-->" * many, "\n".join(["*"] * many)):
            with self.subTest(line[:10]):
                start = time.process_time()
                pr.left_out("probe", "Verdict: pass\nFinal: yes\n" + line)
                self.assertLess(time.process_time() - start, 2)

    def test_a_pass_into_main_is_posted_only_when_final(self):
        for role in pr.FINAL_ROLES:
            for extra in ([], ["--dry-run"]):
                with self.subTest(role, extra=extra):
                    fake = with_lease(FakeGitHub(), role, "grok", "grok")
                    code, _, err = run(fake, *R(role, "grok", "grok", "pass", final=False), *extra)
                    self.assertEqual((code, fake.posted), (1, []))
                    self.assertIn("a %s pass counts only when it is final. Do the full check, then add --final" % role, err)
                    code, _, err = run(fake, *R(role, "grok", "grok", "pass"))
                    self.assertEqual((code, len(fake.posted)), (0, 1), err)
            fake = with_lease(FakeGitHub(base="section/posting"), role, "grok", "grok")
            code, _, err = run(fake, *R(role, "grok", "grok", "pass", final=False))
            self.assertEqual((code, len(fake.posted)), (0, 1), err)

    def test_a_pass_that_is_not_final_holds_no_place(self):
        """The gate names it, and the same seat or another can post the full one on the same commit."""
        for risky in ("no", "yes"):
            body = BODY.replace("Risky: no", "Risky: " + risky)
            for again in ("dot", "grok"):
                with self.subTest(risky=risky, again=again):
                    cs = [result_comment(10 + i, role, HEAD, "claude-3", "claude", "pass")
                          for i, role in enumerate(pr.GATE_ROLES, 1) if risky == "yes"]
                    cs += [result_comment(20 + i, role, HEAD, "dot", "gpt", "pass", final=False, notes="All good.")
                           for i, role in enumerate(pr.GATE_ROLES, 1)]
                    fake = FakeGitHub(comments=cs, body=body)
                    code, out, _ = run(fake, "gate", "--pr", "24")
                    self.assertEqual(code, 1)
                    for role in pr.GATE_ROLES:
                        need, has = (2, 1) if risky == "yes" else (1, 0)
                        self.assertIn("- %s: needs %d pass, has %d; the pass by dot does not count, because it is not "
                                      "marked final\n" % (role, need, has), out)
                        self.assertEqual(run(fake, *L(role, again, "gpt" if again == "dot" else "grok"))[0], 0)
                        code, _, err = run(fake, *R(role, again, "gpt" if again == "dot" else "grok", "pass"))
                        self.assertEqual(code, 0, err)
                    code, out, _ = run(fake, "gate", "--pr", "24")
                    self.assertEqual(code, 0, out)
                    self.assertIn("critic: the pass by dot does not count, because it is not marked final", out)

    # Provider, the model it names, and whether its final pass counts.
    SEATS = {"claude": "duet-5", "gpt": "dot-5", "grok": "grok-5", "human": "boss", "openrouter": "openrouter-moonshotai"}
    MODELS = (("gpt", "gpt-6.3-astra", True), ("grok", "grok-4.7", True), ("human", "human", True),
              ("claude", "claude-fable-5-2", True),
              ("gpt", "gpt-6", False), ("gpt", "gpt-6.2-sol", False), ("gpt", "sol", False), ("gpt", "gpt-6.3-astra or so", False), ("gpt", "claude-fable-5-2", False),
              ("grok", "grok-4.7-high-fast", False), ("human", "gpt-6.3-astra", False),
              ("claude", "claude-opus-5-6", False), ("claude", "fable", False), ("claude", "made-up", False))

    def test_unconfirmed_model_is_refused_before_a_final_lease(self):
        fake = FakeGitHub()
        code, _, err = run(fake, "lease", "--pr", "24", "--role", "critic", "--sha", HEAD,
                           "--seat", "grok", "--provider", "grok")
        self.assertEqual(code, 1)
        self.assertIn("unconfirmed model", err)
        self.assertEqual(fake.posted, [])
        fake = FakeGitHub()
        code, _, err = run(fake, *L("critic", "grok", "grok", model="grok-4"))
        self.assertEqual(code, 1)
        self.assertIn("not a model this tool knows", err)
        self.assertEqual(fake.posted, [])
        fake = FakeGitHub()
        code, _, err = run(fake, *L("critic", "claude-3", "claude", proof="setting"))
        self.assertEqual(code, 1)
        self.assertIn("owner's setting counts as proof only for GPT", err)
        fake = FakeGitHub()
        code, _, err = run(fake, *L("critic", "grok", "grok", proof="setting"))
        self.assertEqual(code, 0, err)
        fake = FakeGitHub()
        code, _, err = run(fake, *L("probe", "dot", "gpt", proof="setting"))
        self.assertEqual(code, 0, err)
        self.assertIn("Proof: setting", fake.posted[0]["body"])

    def test_a_model_that_only_builds_gets_no_final_lease_and_posts_no_final_pass(self):
        for role in pr.FINAL_ROLES:
            for model in ("gpt-6.2-sol", "GPT-6.2 Sol", "sol"):
                for proof, told in (("own", "a final pass needs a top model"), ("setting", "setting counts as proof only for GPT (gpt-6.3-astra)")):
                    with self.subTest(role, model=model, proof=proof):
                        fake = FakeGitHub()
                        code, _, err = run(fake, *L(role, "dot", "gpt", model=model, proof=proof))
                        self.assertEqual((code, fake.posted), (1, []))
                        self.assertIn(told, err)
                fake = with_lease(FakeGitHub(), role, "dot", "gpt")
                code, _, err = run(fake, *R(role, "dot", "gpt", "pass", model=model))
                self.assertEqual((code, fake.posted), (1, []))
                self.assertIn("a final pass needs a top model", err)

    def test_a_final_lease_takes_no_other_word_as_proof(self):
        for proof in ("trust me", "yes", "own-ish", ""):
            with self.assertRaisesRegex(pr.Refused, "needs --proof own"):
                pr.check_confirmed_model(mock.Mock(role="critic", provider="grok", model="grok-4.7", proof=proof))

    def test_a_fail_into_main_needs_the_confirmed_lease_too(self):
        """The README and the tool say the same: no --model, no lease, and so no result, not even a fail."""
        for role in pr.FINAL_ROLES:
            fake = FakeGitHub()
            code, _, err = run(fake, "lease", "--pr", "24", "--role", role, "--sha", HEAD, "--seat", "grok", "--provider", "grok")
            self.assertEqual((code, fake.posted), (1, []))
            self.assertIn("needs --model", err)
            self.assertEqual(run(fake, *R(role, "grok", "grok", "fail"))[0], 1)
            self.assertEqual(run(fake, *L(role, "grok", "grok"))[0], 0)
            code, _, err = run(fake, *R(role, "grok", "grok", "fail"))
            self.assertEqual(code, 0, err)
        with open(os.path.join(os.path.dirname(os.path.abspath(pr.__file__)), "README.md"), encoding="utf-8") as readme:
            rule = next(line for line in readme if line.startswith("- A fail counts from any model"))
        self.assertIn("always needs `--model` and `--proof`", rule)
        self.assertIn("For every other check, take the lease without `--model`", rule)
        fake = FakeGitHub(base="section/posting")
        code, _, err = run(fake, "lease", "--pr", "24", "--role", "critic", "--sha", HEAD, "--seat", "grok", "--provider", "grok")
        self.assertEqual(code, 0, err)

    def test_only_a_top_model_can_take_or_post_a_final_check(self):
        for provider, model, good in self.MODELS:
            seat = self.SEATS[provider]
            for role in pr.GATE_ROLES:
                with self.subTest(provider=provider, model=model, role=role):
                    fake = FakeGitHub()
                    code, _, err = run(fake, *L(role, seat, provider, model=model))
                    self.assertEqual((code, len(fake.posted)), (0, 1) if good else (1, 0), err)
                    known = pr.known_model(model, (provider,))
                    if not good:
                        self.assertIn("top model named in full (for %s: " % provider if known else
                                      "%s is not a model this tool knows for %s" % (model, provider), err)
                    fake = with_lease(FakeGitHub(), role, seat, provider)
                    code, _, err = run(fake, *R(role, seat, provider, "pass", model=model))
                    self.assertEqual((code, len(fake.posted)), (0, 1) if good else (1, 0), err)
                    if not good:
                        self.assertIn("must be done again on one" if known else "Name the model that really did the check", err)
                    # A fail is never turned away.
                    fake = with_lease(FakeGitHub(), role, seat, provider)
                    self.assertEqual(run(fake, *R(role, seat, provider, "fail", model=model))[0], 0)

    def test_a_pass_by_a_weaker_model_holds_no_place(self):
        """Posted without the script. The gate names it and says why, and its seat can post a real one."""
        for risky in ("no", "yes"):
            for provider, model, good in self.MODELS:
                seat = self.SEATS[provider]
                with self.subTest(risky=risky, provider=provider, model=model):
                    cs = [result_comment(10 + i, role, HEAD, "claude-3", "claude", "pass")
                          for i, role in enumerate(pr.GATE_ROLES, 1) if risky == "yes"]
                    cs += [result_comment(20 + i, role, HEAD, seat, provider, "pass", model=model)
                           for i, role in enumerate(pr.GATE_ROLES, 1)]
                    if provider == "claude" and risky == "yes":
                        continue  # two Claude checkers are never enough there
                    fake = FakeGitHub(comments=cs, body=BODY.replace("Risky: no", "Risky: " + risky))
                    code, out, _ = run(fake, "gate", "--pr", "24")
                    self.assertEqual(code, 0 if good else 1, out)
                    if good:
                        continue
                    self.assertIn("the pass by %s does not count, because a final pass needs a top model" % seat, out)
                    self.assertIn("and it names %s\n" % model, out)
                    for role in pr.GATE_ROLES:
                        self.assertEqual(run(fake, *L(role, seat, provider))[0], 0)
                        self.assertEqual(run(fake, *R(role, seat, provider, "pass"))[0], 0)
                    self.assertEqual(run(fake, "gate", "--pr", "24")[0], 0)

    def test_a_weaker_models_fail_still_blocks(self):
        cs = [result_comment(i, role, HEAD, "dot", "gpt", "pass") for i, role in enumerate(pr.GATE_ROLES, 1)]
        cs.append(result_comment(9, "critic", HEAD, "grok", "grok", "fail", model="made-up"))
        code, out, _ = run(FakeGitHub(comments=cs), "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("critic: fail by grok", out)

    def test_other_checks_may_use_any_model(self):
        for role, notes in (("compliance", ""), ("plan-check", PLAN)):
            fake = with_lease(FakeGitHub(), role, "dot", "gpt")
            code, _, err = run(fake, *(R(role, "dot", "gpt", "pass", model="gpt-6") + ["--notes", notes]))
            self.assertEqual(code, 0, err)

    def test_what_a_pass_hides_in_a_comment_does_not_count(self):
        """Posted without the script. Every line a pass rests on must be one that people can see."""
        why = {"Final: yes": "- %s: needs 1 pass, has 0; the pass by dot does not count, because it is not marked final\n",
               "Verdict: pass": "- %s: the result by dot can't be read, because it says neither pass nor fail."}
        for role in pr.GATE_ROLES:
            for line, said in why.items():
                for hidden in ("<!--\n%s\n-->", "<!-- note\r\n%s\r\n-->", "<!-- note\n%s\n--> "):
                    for shown in ("", line.split(":")[0] + ": no\n") if line == "Final: yes" else ("",):
                        with self.subTest(role, line=line, hidden=hidden, shown=shown):
                            cs = [result_comment(i, r, HEAD, "dot", "gpt", "pass") for i, r in enumerate(pr.GATE_ROLES, 1)]
                            bad = cs[pr.GATE_ROLES.index(role)]
                            bad["body"] = bad["body"].replace(line, shown + hidden % line)
                            self.assertEqual(pr.results_for(cs, role, HEAD), [])
                            code, out, _ = run(FakeGitHub(comments=cs), "gate", "--pr", "24")
                            self.assertEqual(code, 1)
                            self.assertIn(said % role, out)

    def test_a_fail_blocks_even_when_hidden(self):
        whole = result_comment(1, "critic", HEAD, "dot", "gpt", "fail")
        whole["body"] = whole["body"].replace("Verdict: fail", "<!--\nVerdict: fail\n-->")
        behind = result_comment(1, "critic", HEAD, "dot", "gpt", "fail")
        behind["body"] = behind["body"].replace("Verdict: fail", "<!--\nVerdict: pass\n-->\nVerdict: fail")
        for comment in (whole, behind):
            code, out, _ = run(FakeGitHub(comments=[comment]), "gate", "--pr", "24")
            self.assertEqual(code, 1)
            self.assertIn("- critic: fail by dot", out)

    def test_a_fail_that_is_not_final_still_blocks(self):
        for role in pr.GATE_ROLES:
            for final in (True, False):
                with self.subTest(role, final=final):
                    cs = [result_comment(i, r, HEAD, "dot", "gpt", "pass") for i, r in enumerate(pr.GATE_ROLES, 1)]
                    cs.append(result_comment(9, role, HEAD, "grok", "grok", "fail", final=final, notes=""))
                    code, out, _ = run(FakeGitHub(comments=cs), "gate", "--pr", "24")
                    self.assertEqual(code, 1)
                    self.assertIn("- %s: fail by grok" % role, out)

    def test_only_a_final_probe_pass_needs_the_lines(self):
        for role, answer, final in (("probe", "fail", True), ("probe", "fail", False),
                                    ("critic", "pass", True), ("shield", "pass", True)):
            with self.subTest(role, verdict=answer, final=final):
                fake = with_lease(FakeGitHub(), role, "grok", "grok")
                code, _, err = run(fake, *(R(role, "grok", "grok", answer, final=False) + ["--final"] * final))
                self.assertEqual((code, len(fake.posted)), (0, 1), err)

    def test_gate_does_not_count_a_final_probe_that_leaves_a_line_out(self):
        others = [result_comment(1, "critic", HEAD, "dot", "gpt", "pass"),
                  result_comment(2, "shield", HEAD, "dot", "gpt", "pass")]
        for name, (notes, missing) in self.THIN.items():  # posted by hand, so the script never saw it
            with self.subTest(name):
                thin = result_comment(3, "probe", HEAD, "dot", "gpt", "pass", notes=notes)
                code, out, _ = run(FakeGitHub(comments=others + [thin]), "gate", "--pr", "24")
                self.assertEqual(code, 1)
                self.assertIn("- probe: needs 1 pass, has 0; the pass by dot does not count, "
                              "because it leaves out: %s\n" % missing, out)
        again = result_comment(4, "probe", HEAD, "dot", "gpt", "pass")
        self.assertEqual(run(FakeGitHub(comments=others + [thin, again]), "gate", "--pr", "24")[0], 0)

    def test_gate_risky_thin_probe_is_not_the_second_checker(self):
        good, thin = PROBE_NOTES, "All good."
        for first, second, ready in ((good, good, 0), (good, thin, 1), (thin, good, 1), (thin, thin, 1)):
            cs = [result_comment(n * 10 + i, role, HEAD, seat, provider, "pass", notes=notes if role == "probe" else None)
                  for n, (seat, provider, notes) in enumerate((("claude-3", "claude", first), ("dot", "gpt", second)))
                  for i, role in enumerate(("critic", "shield", "probe"), 1)]
            with self.subTest(first=first, second=second):
                code, out, _ = run(FakeGitHub(comments=cs, body=BODY.replace("Risky: no", "Risky: yes")), "gate", "--pr", "24")
                self.assertEqual(code, ready, out)

    def test_a_failed_probe_blocks_with_every_line_left_out(self):
        cs = [result_comment(1, "critic", HEAD, "dot", "gpt", "pass"), result_comment(2, "shield", HEAD, "dot", "gpt", "pass"),
              result_comment(3, "probe", HEAD, "dot", "gpt", "pass"),
              result_comment(4, "probe", HEAD, "grok", "grok", "fail", notes="")]
        code, out, _ = run(FakeGitHub(comments=cs), "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("probe: fail by grok", out)

    def test_a_seat_whose_probe_left_a_line_out_can_post_it_again(self):
        thin = result_comment(1, "probe", HEAD, "grok", "grok", "pass", notes="All good.")
        for body in (BODY, BODY.replace("Risky: no", "Risky: yes")):
            fake = FakeGitHub(comments=[thin], body=body)
            self.assertEqual(run(fake, *L("probe", "grok", "grok"))[0], 0)
            code, _, err = run(fake, *(R("probe", "grok", "grok", "pass") + ["--final", "--notes", PROBE_NOTES]))
            self.assertEqual(code, 0, err)

    def test_the_examples_people_copy_pass(self):
        root = os.path.dirname(os.path.dirname(HERE))
        for path in (".agents/skills/qa/SKILL.md", "START-HERE.md", "tools/post-result/README.md"):
            with self.subTest(path), open(os.path.join(root, path), encoding="utf-8") as fh:
                blocks = [b for b in fh.read().split("```")[1::2] if "Full checks:" in b]
                self.assertTrue(blocks)
                for block in blocks:
                    self.assertEqual(pr.left_out("probe", "Verdict: pass\nFinal: yes\n" + block), [])

    def test_normal_pr_same_model_refused(self):
        fake = FakeGitHub()
        code, _, err = run(fake, *R("critic", "claude-3", "claude", "pass", model="sonnet"))
        self.assertEqual(code, 1)
        self.assertIn("different model", err)

    def test_normal_pr_unknown_builder_model_refused(self):
        fake = FakeGitHub(body="Builder seat: claude-2\nBuilder provider: claude\nRisky: no")
        code, _, err = run(fake, *R("critic", "grok", "grok", "pass"))
        self.assertEqual(code, 1)
        self.assertIn("has no 'Builder model:' line", err)

    def test_gate_main_needs_final_pass(self):
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass", final=False),
              result_comment(2, "shield", HEAD, "claude-3", "claude", "pass"),
              result_comment(3, "probe", HEAD, "brother", "human", "pass")]
        code, out, _ = run(FakeGitHubMain(comments=cs, body=BODY), "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("- critic: needs 1 pass, has 0; the pass by grok does not count, because it is not marked final\n", out)
        code, out, _ = run(FakeGitHub(comments=cs, body=BODY, base="section/posting", checks=self.OK_CHECKS), "gate", "--pr", "24")
        self.assertEqual(code, 0, out)

    def test_gate_risky_different_company_ready(self):
        body = "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: sonnet\nRisky: yes"
        cs = []
        i = 1
        for role in ("critic", "shield", "probe"):
            cs.append(result_comment(i, role, HEAD, "claude-3", "claude", "pass"))
            cs.append(result_comment(i + 1, role, HEAD, "gpt", "gpt", "pass"))
            i += 2
        code, out, _ = self.gate(cs, body)
        self.assertEqual(code, 0, out)


    def test_body_cannot_hide_claimed_builder(self):
        fake = FakeGitHub(body="Part 1 of 2. #12\nBuilder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                          issues={12: {"labels": [], "body": ""}},
                          issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)

    def spoof_fake(self, mode):
        """A PR whose body names a false builder, linked to job issue #12 claimed by claude-2."""
        spoof = "Part 1 of 2. #12\nBuilder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no"
        issues = {} if mode == "missing" else {12: {"labels": [], "body": ""}}
        claim = {12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                       "author_association": "OWNER"}]}

        class Lookup(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "GET" and "/issues/12" in path:
                    if mode == "api" and "/comments" not in path:
                        raise pr.Refused("GitHub answered 500 on GET %s. Nothing was posted." % path, status=500)
                    if mode == "comments" and "/comments" in path:
                        raise pr.Refused("GitHub answered 502 on GET %s. Nothing was posted." % path, status=502)
                    if mode == "json" and "/comments" not in path:
                        return ["not", "an", "issue"]
                return super().__call__(method, path, token, body)
        fake = Lookup(body=spoof, issues=issues, issue_comments=claim)
        fake.links = [12]
        return fake

    def test_failed_linked_issue_lookup_refuses_check_lease_and_result(self):
        for mode in ("api", "comments", "missing", "json"):
            fake = self.spoof_fake(mode)
            code, _, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual(code, 1, mode)
            if mode == "missing":
                self.assertIn("no linked job issue with a claim", err, mode)
            else:
                self.assertIn("issue #12", err, mode)
                self.assertIn("Retry later", err, mode)
            with_lease(fake, "critic", "grok", "grok")
            code, _, err = run(fake, *R("critic", "grok", "grok", "pass"))
            self.assertEqual(code, 1, mode)
            if mode == "missing":
                self.assertIn("no linked job issue with a claim", err, mode)
            else:
                self.assertIn("Retry later", err, mode)
            self.assertEqual(fake.posted, [], mode)

    def test_body_line_spoof_refused_when_claim_lookup_fails(self):
        for mode in ("api", "comments", "missing", "json"):
            fake = self.spoof_fake(mode)
            code, _, err = run(fake, *L("critic", "claude-2", "claude"))
            self.assertEqual(code, 1, mode)
            if mode == "missing":
                self.assertIn("no linked job issue with a claim", err, mode)
            else:
                self.assertIn("fails closed", err, mode)
            self.assertEqual(fake.posted, [], mode)

    def test_linked_issue_claim_normal_path_still_passes(self):
        fake = self.spoof_fake("ok")
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)
        self.assertIn("Lease won", out)


    def test_links_to_other_repos_or_discussions_are_not_job_issues(self):
        foreign = graphql_response(closing=[(12, pr.DEFAULT_REPO), (800, "another/project")])
        fake = ExplicitGraphQL(foreign, body="Builder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                               issues={12: {"labels": [], "body": ""},
                                       800: {"labels": [{"name": "orch:grok"}], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                     "author_association": "OWNER"}]})
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)

    def test_malformed_claim_comments_refuse(self):
        for bad in (None, {}, ["not a comment"]):
            class Bad(FakeGitHub):
                def __call__(self, method, path, token, body=None):
                    if method == "GET" and "/issues/12/comments" in path:
                        return bad
                    return super().__call__(method, path, token, body)
            fake = Bad(body="Fixes #12\nBuilder seat: dot-9\nBuilder provider: gpt\nRisky: no",
                       issues={12: {"labels": [], "body": ""}})
            code, _, err = run(fake, *L("critic", "claude-2", "claude"))
            self.assertEqual(code, 1, repr(bad))
            self.assertIn("Retry later", err, repr(bad))
            self.assertEqual(fake.posted, [], repr(bad))

    def test_malformed_claim_records_refuse(self):
        spoof = "Fixes #12\nBuilder seat: dot-9\nBuilder provider: gpt\nRisky: no"
        claim = [{"id": 1, "body": "Builder seat: claude-2", "author_association": "OWNER"}]

        class EmptyIssue(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "GET" and path.endswith("/issues/12"):
                    return {}
                return super().__call__(method, path, token, body)

        class NoAssociation(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "GET" and "/issues/12/comments" in path:
                    return [{"id": 1, "body": "Builder seat: claude-2"}] if "page=1" in path else []
                return super().__call__(method, path, token, body)
        fake = EmptyIssue(body=spoof, issues={12: {"labels": [], "body": ""}}, issue_comments={12: claim})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("Retry later", err)
        self.assertEqual(fake.posted, [])
        fake = NoAssociation(body=spoof, issues={12: {"labels": [], "body": ""}}, issue_comments={12: claim})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)
        self.assertEqual(fake.posted, [])
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)
        self.assertEqual(fake.posted, [])

    def test_linked_pull_request_is_not_a_job_issue(self):
        fake = FakeGitHub(body="Follows #9\nFixes #12",
                          issues={9: {"labels": [], "body": "Builder seat: grok\nBuilder provider: grok\nBuilder model: grok-4.7", "pull_request": {}},
                                  12: {"labels": [], "body": ""}},
                          issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                "author_association": "OWNER"}]})
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)


    def test_external_issue_urls_are_not_local_job_issues(self):
        response = graphql_response(closing=[(12, pr.DEFAULT_REPO), (800, "another/project")])
        fake = ExplicitGraphQL(response, body="See https://gitlab.com/org/project/-/issues/800",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                     "author_association": "OWNER"}]})
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)

    def spoof_with_ref(self, ref):
        return FakeGitHub(body="Builder seat: dot-9\nBuilder provider: gpt\nRisky: no\nHandoff:\n" + ref,
                          issues={12: {"labels": [], "body": ""}},
                          issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                                "author_association": "OWNER"}]})


    def test_same_repo_issue_link_forms_still_find_the_claim(self):
        response = graphql_response(closing=[12])
        fake = ExplicitGraphQL(response, body="Builder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)


    def test_markdown_link_to_other_repo_is_not_a_local_issue(self):
        response = graphql_response(closing=[12], timeline=[
            {"__typename": "CrossReferencedEvent",
             "source": {"__typename": "PullRequest", "number": 9}}])
        fake = ExplicitGraphQL(response, body="Builder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                     "author_association": "OWNER"}]})
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)

    def test_malformed_pull_request_marker_refuses(self):
        for marker in (None, False):
            fake = FakeGitHub(body="Fixes #12\nBuilder seat: dot-9\nRisky: no",
                              issues={12: {"labels": [], "body": "Builder seat: claude-2", "pull_request": marker}})
            code, _, err = run(fake, *L("critic", "claude-2", "claude"))
            self.assertEqual(code, 1, repr(marker))
            self.assertIn("Retry later", err, repr(marker))
            self.assertEqual(fake.posted, [], repr(marker))


    def test_text_that_only_looks_like_an_issue_link_is_ignored(self):
        response = graphql_response(closing=[])
        fake = ExplicitGraphQL(response, body="Builder seat: claude-2\nRisky: no",
                               issues={})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("Link the job issue", err)
        self.assertEqual(fake.posted, [])

    def test_trusted_claim_comment_without_body_refuses(self):
        class NoBody(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "GET" and "/issues/12/comments" in path:
                    return [{"id": 1, "author_association": "OWNER"}] if "page=1" in path else []
                return super().__call__(method, path, token, body)
        fake = NoBody(body="Fixes #12\nBuilder seat: dot-9\nRisky: no",
                      issues={12: {"labels": [], "body": ""}})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("Retry later", err)
        self.assertEqual(fake.posted, [])

    def test_unreadable_issue_labels_or_body_refuse(self):
        for bad in ({"labels": "orch:duet", "body": None}, {"labels": [{"noname": 1}], "body": ""},
                    {"labels": [], "body": ["x"]}):
            issue = dict({"number": 12}, **bad)

            class Bad(FakeGitHub):
                def __call__(self, method, path, token, body=None):
                    if method == "GET" and path.endswith("/issues/12"):
                        return issue
                    return super().__call__(method, path, token, body)
            fake = Bad(body="Fixes #12\nBuilder seat: dot-9\nRisky: no", issues={12: {"labels": []}})
            code, _, err = run(fake, *L("critic", "duet", "claude"))
            self.assertEqual(code, 1, repr(bad))
            self.assertIn("Retry later", err, repr(bad))
            self.assertEqual(fake.posted, [], repr(bad))

    def test_graphql_linked_issue_finds_builder(self):
        fake = FakeGitHub(body="Builder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                          issues={12: {"labels": [], "body": ""}},
                          issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                "author_association": "OWNER"}]})
        fake.links = [12]
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)

    def test_graphql_no_linked_issue_refuses_check_even_with_body_builder(self):
        fake = FakeGitHub(body=BODY)
        fake.links = []
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("Fixes #N", err)
        self.assertEqual(fake.posted, [])
        code, _, err = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("Fixes #N", err)

    def test_graphql_error_and_malformed_refuse_check(self):
        for links in (pr.Refused("GitHub answered 502 on POST /graphql. Nothing was posted.", status=502), "malformed"):
            fake = FakeGitHub(body=BODY)
            fake.links = links
            code, _, err = run(fake, *L("probe", "grok", "grok"))
            self.assertEqual(code, 1, repr(links))
            self.assertIn("Retry later", err, repr(links))
            self.assertEqual(fake.posted, [], repr(links))

    def test_body_spoof_does_not_hide_graphql_linked_builder(self):
        fake = FakeGitHub(body="Builder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                          issues={12: {"labels": [], "body": ""}},
                          issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                "author_association": "OWNER"}]})
        fake.links = [12]
        code, _, err = run(fake, *L("shield", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        self.assertEqual(fake.posted, [])

    def test_fix_round_allowed_when_no_linked_issue_or_lookup_fails(self):
        for links in ([], pr.Refused("GitHub answered 502 on POST /graphql. Nothing was posted.", status=502)):
            fake = FakeGitHub(body=BODY)
            fake.links = links
            code, out, err = run(fake, *R("fix-round", "claude-2", "claude", "pass"))
            self.assertEqual(code, 0, repr(links) + out + err)

    def test_timeline_mention_from_issue_still_excludes_the_builder(self):
        class Timeline(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "POST" and path == "/graphql":
                    repo = {"nameWithOwner": pr.DEFAULT_REPO}
                    return {"data": {"repository": {"pullRequest": {
                        "closingIssuesReferences": {"nodes": [], "pageInfo": {"hasNextPage": False}},
                        "timelineItems": {"nodes": [
                            {"__typename": "CrossReferencedEvent",
                             "source": {"__typename": "Issue", "number": 12, "repository": repo}},
                            {"__typename": "CrossReferencedEvent",
                             "source": {"__typename": "PullRequest", "number": 9}}],
                            "pageInfo": {"hasNextPage": False}}}}}}
                return super().__call__(method, path, token, body)
        fake = Timeline(body="Builder seat: dot-9\nRisky: no", issues={12: {"labels": [], "body": ""}},
                        issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                              "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)
        self.assertEqual(fake.posted, [])


    def test_timeline_connected_issue_counts_as_link(self):
        class Timeline(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "POST" and path == "/graphql":
                    repo = {"nameWithOwner": pr.DEFAULT_REPO}
                    return {"data": {"repository": {"pullRequest": {
                        "closingIssuesReferences": {"nodes": [], "pageInfo": {"hasNextPage": False}},
                        "timelineItems": {"nodes": [
                            {"__typename": "ConnectedEvent",
                             "subject": {"__typename": "Issue", "number": 12, "repository": repo}}],
                            "pageInfo": {"hasNextPage": False}}}}}}
                return super().__call__(method, path, token, body)
        fake = Timeline(body="Builder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no", issues={12: {"labels": [], "body": ""}},
                        issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                              "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)

    def test_malformed_linked_issue_metadata_refuses(self):
        class Timeline(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "POST" and path == "/graphql":
                    repo = {"nameWithOwner": pr.DEFAULT_REPO}
                    return {"data": {"repository": {"pullRequest": {
                        "closingIssuesReferences": {"nodes": [
                            {"number": 12, "repository": repo},
                            {"number": 13, "repository": {}}],
                            "pageInfo": {"hasNextPage": False}},
                        "timelineItems": {"nodes": [], "pageInfo": {"hasNextPage": False}}}}}}
                return super().__call__(method, path, token, body)
        fake = Timeline(body="Builder seat: dot-9\nRisky: no", issues={12: {"labels": [], "body": ""}},
                        issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                              "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("could not be read", err)
        self.assertEqual(fake.posted, [])


    def test_section_branch_body_ref_allows_non_builder_and_refuses_builder(self):
        fake = ExplicitGraphQL(graphql_response(closing=[]),
                               body="Part 1 of 2.\nFixes #12\nBuilder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                               base="section/posting",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)

    def test_disconnected_issue_still_excludes_the_builder(self):
        repo = {"nameWithOwner": pr.DEFAULT_REPO}
        response = graphql_response(closing=[], timeline=[
            {"__typename": "ConnectedEvent",
             "subject": {"__typename": "Issue", "number": 12, "repository": repo}}])
        fake = ExplicitGraphQL(response, body="Builder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)

    def test_human_claim_allows_a_bot_check(self):
        fake = ExplicitGraphQL(graphql_response(closing=[12]),
                               body="Fixes #12\nRisky: no",
                               issues={12: {"labels": [{"name": "who:human"}, {"name": "claimed"}], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Claimed by me. I'll update when I can.",
                                                     "author_association": "OWNER"}]})
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)

    def test_no_job_issue_refusal_names_both_link_ways(self):
        fake = ExplicitGraphQL(graphql_response(closing=[]), body="Builder seat: claude-2\nRisky: no")
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("Fixes #N", err)
        self.assertIn("Development sidebar", err)
        self.assertEqual(fake.posted, [])
        code, out, err = run(fake, *R("fix-round", "claude-2", "claude", "pass"))
        self.assertEqual(code, 0, out + err)

    def test_missing_labels_refuse_a_check_role(self):
        class NoLabels(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "GET" and path.endswith("/issues/12"):
                    return {"number": 12, "body": ""}
                return super().__call__(method, path, token, body)
        fake = NoLabels(body="Fixes #12\nBuilder seat: dot-9\nRisky: no",
                        issues={12: {"labels": [], "body": ""}},
                        issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                              "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("Retry later", err)
        self.assertEqual(fake.posted, [])


    def test_human_builder_cannot_be_checked_by_a_human_seat(self):
        fake = ExplicitGraphQL(graphql_response(closing=[12]),
                               body="Fixes #12\nRisky: no",
                               issues={12: {"labels": [{"name": "who:human"}], "body": "", "author_association": "OWNER"}},
                               issue_comments={12: [{"id": 1, "body": "Claimed by me. I'll update when I can.",
                                                     "author_association": "OWNER"}]})
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)
        fake.posted = []
        code, _, err = run(fake, *L("critic", "brother", "human"))
        self.assertEqual(code, 1)
        self.assertIn("Only a bot seat may check it", err)
        self.assertEqual(fake.posted, [])


    def test_outside_comment_cannot_clear_an_excluded_seats_failure(self):
        cs = [result_comment(1, "critic", HEAD, "dot", "gpt", "pass"),
              result_comment(2, "compliance", HEAD, "grok", "grok", "fail"),
              result_comment(3, "shield", HEAD, "claude-3", "claude", "fail", final=False)]
        fake = FakeGitHub(comments=cs, base="section/posting", body="Fixes #12\nBuilder seat: claude-2\nBuilder provider: claude\nBuilder model: sonnet\nRisky: no",
                          issues={12: {"labels": [], "body": "", "author_association": "OWNER"}},
                          issue_comments={12: [
                              {"id": 1, "body": "Builder seat: claude-2", "author_association": "OWNER"},
                              {"id": 2, "body": "Builder seat: grok\nBuilder seat: claude-3",
                               "author_association": "NONE"}]})
        code, out, err = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 1, out + err)
        self.assertIn("compliance: fail by grok", out)
        self.assertIn("shield: fail by claude-3", out)


    def test_untrusted_seat_does_not_clear_human_builder_protection(self):
        fake = ExplicitGraphQL(graphql_response(closing=[12]),
                               body="Fixes #12\nRisky: no",
                               issues={12: {"labels": [{"name": "who:human"}], "body": ""}},
                               issue_comments={12: [
                                   {"id": 1, "body": "Claimed by me. I'll update when I can.",
                                    "author_association": "OWNER"},
                                   {"id": 2, "body": "Builder seat: grok", "author_association": "NONE"}]})
        code, out, err = run(fake, *L("critic", "dot", "gpt"))
        self.assertEqual(code, 0, out + err)
        fake.posted = []
        code, _, err = run(fake, *L("critic", "brother", "human"))
        self.assertEqual(code, 1)
        self.assertIn("Only a bot seat may check it", err)
        self.assertEqual(fake.posted, [])

    def test_foreign_body_ref_is_not_proof_of_a_job_issue(self):
        fake = ExplicitGraphQL(graphql_response(closing=[]),
                               body="See https://github.com/another/project/issues/12\nBuilder seat: dot-9\nRisky: no",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)
        self.assertEqual(fake.posted, [])
        fake = ExplicitGraphQL(graphql_response(closing=[]),
                               body="See another/project#12\nRisky: no",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)

    def test_prose_claimed_by_me_is_not_a_human_claim(self):
        fake = ExplicitGraphQL(graphql_response(closing=[12]),
                               body="Fixes #12\nRisky: no",
                               issues={12: {"labels": [], "body": "This has not been claimed by me."}},
                               issue_comments={12: [{"id": 1, "body": "This has not been claimed by me.",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)
        self.assertEqual(fake.posted, [])

    def test_mention_only_claim_is_not_proof(self):
        repo = {"nameWithOwner": pr.DEFAULT_REPO}
        response = graphql_response(closing=[], timeline=[
            {"__typename": "CrossReferencedEvent",
             "source": {"__typename": "Issue", "number": 12, "repository": repo}}])
        fake = ExplicitGraphQL(response, body="Builder seat: dot-9\nRisky: no",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertEqual(fake.posted, [])

    def mentioned_by(self, note, body_ref=""):
        """A risky GPT-built PR with two Claude passes per role. Claude's own job, #13, mentions the PR in its note."""
        mention = {"__typename": "CrossReferencedEvent",
                   "source": {"__typename": "Issue", "number": 13, "repository": {"nameWithOwner": pr.DEFAULT_REPO}}}
        claim = "Builder seat: %s\nBuilder provider: %s\nBuilder model: %s"
        passes = [result_comment(10 + i, role, HEAD, seat, "claude", "pass")
                  for i, (role, seat) in enumerate((r, s) for r in pr.GATE_ROLES for s in ("duet", "claude-3"))]
        return ExplicitGraphQL(graphql_response(closing=[12], timeline=[mention]), comments=passes,
                               body="Fixes #12\n%s\nBuilder seat: dot\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: yes" % body_ref,
                               issues={12: {"labels": ["orch:dot"]}, 13: {"labels": ["orch:duet"], "state": "open"}},
                               issue_comments={12: [{"id": 1, "body": claim % ("dot", "gpt", "gpt-6"), "author_association": "OWNER"}],
                                               13: [{"id": 2, "body": claim % ("duet", "claude", "claude-opus-5-6"), "author_association": "OWNER"},
                                                    {"id": 3, "body": note, "author_association": "OWNER"}]})

    def check_mention(self, note, counts):
        """Whether #13 counts as a builder, seen through both the gate and a lease by its seat."""
        code, out, err = run(self.mentioned_by(note), "gate", "--pr", "24")
        self.assertEqual(code, counts, note + out + err)
        fake = self.mentioned_by(note)
        fake.comments = []
        self.assertEqual(run(fake, *L("critic", "duet", "claude"))[0], counts, note)
        self.assertEqual(run(fake, *L("critic", "dot", "gpt"))[0], 1, note)

    def test_job_whose_note_names_another_pr_is_not_the_builder(self):
        for note in ("Branch or PR: section/y, PR #25.\nNext step: merge #24 first.", "- **Branch or PR:** PR 25",
                     "Branch or PR: PR #25, depends on #24.", "Branch or PR: PR #240.", "Branch or PR: work-2, PR 25.",
                     "Branch or PR: https://github.com/%s/pull/240" % pr.DEFAULT_REPO):
            self.check_mention(note, 0)

    def test_job_whose_note_names_the_pr_or_is_unclear_still_counts(self):
        for note in ("Branch or PR: section/y, PR #24, commit abc.", "Branch or PR: section/y, PR 24.\nNow: #24 in review.",
                     "- **Branch or PR:** #24", "> Branch or PR: PR 24", "### Branch or PR: #24", "Branch: y, PR #24",
                     "Branch or PR: PRs #20 and #24", "Branch or PR: work. Worktree ../x, PR #20.",
                     "Branch or PR: https://github.com/%s/pull/24" % pr.DEFAULT_REPO,
                     "Next step: merge #24 first.", "Branch or PR:\n#24", "Branch or PR: y, not open yet. See #24."):
            self.check_mention(note, 1)

    def test_job_that_just_started_on_another_branch_is_not_the_builder(self):
        # Dec 29, 2026: a new job's note said to keep another PR's merge hold. That PR lost its passes and left the queue.
        for note in ("Branch or PR: claude/new-job, no PR yet\nNext step: keep the merge hold on #24.",
                     "- **Branch or PR:** `dot/e13-p7k4`, no PR yet.", "Branch or PR: section/y, no PR", "Branch: a1/b.c_d/e2, No PR yet  "):
            self.check_mention(note, 0)

    def test_job_that_just_started_still_counts_when_its_note_may_mean_this_pr(self):
        for line in ("work, no PR yet", "`work`, no PR yet", "origin/work, no PR yet", "Claude/WORK, no PR yet",
                     "claude/new-job, no PR yet, see #24", "claude/new-job, no PR yet. Goes in with section/z.",
                     "claude/new-job, no PR of its own", "claude/new-job, no PR yet\nBranch or PR: work", "claude/new-job",
                     "work, no PR yet\nBranch or PR: claude/new-job, no PR yet",
                     "claude/new-job, no PR yet\nBranch or PR: claude/new-job, ships in another PR", "no PR yet", "none, no PR yet",
                     "n/a, no PR yet", "claude/new-job, not open yet", "claude/new-job and work, no PR yet", ", no PR yet",
                     "`claude/new-job, no PR yet", "\nclaude/new-job, no PR yet"):
            self.check_mention("Branch or PR: " + line, 1)

    def test_no_pr_yet_never_clears_a_job_this_pr_did(self):
        note = "Branch or PR: claude/new-job, no PR yet"
        for body_ref in ("Fixes #13", "Part of #13"):
            fake = self.mentioned_by(note, body_ref=body_ref)
            self.assertEqual(run(fake, "gate", "--pr", "24")[0], 1, body_ref)
        part = self.mentioned_by(note)
        part.issues[13]["parent_issue_url"] = "https://api.github.com/repos/%s/issues/12" % pr.DEFAULT_REPO
        finished = self.mentioned_by(note)
        finished.issues[13]["state"] = "closed"  # finished work got in through some PR, so the note is out of date
        reopened = self.mentioned_by(note)
        reopened.issues[13]["state_reason"] = "reopened"
        for fake in (part, finished, reopened):
            self.assertEqual(run(fake, "gate", "--pr", "24")[0], 1)
            fake.comments = []
            self.assertEqual(run(fake, *L("critic", "duet", "claude"))[0], 1)
        no_state = self.mentioned_by(note)
        del no_state.issues[13]["state"]
        self.assertEqual(run(no_state, "gate", "--pr", "24")[0], 1)

    def test_no_pr_yet_never_clears_a_job_that_this_prs_own_text_names(self):
        # Work can be merged by hand into someone else's branch and never get a PR of its own. Then the text names its job.
        note = "Branch or PR: claude/new-job, no PR yet"
        url = "https://github.com/%s/issues/13" % pr.DEFAULT_REPO
        for text in ("", "Parts: #13", "Includes the work of #13.", "Builds on #13", "See [the job](%s)." % url, "- [x] #13"):
            for graphql in (True, False):
                fake = self.mentioned_by(note, body_ref=text)
                if not graphql:
                    fake.response = None
                    fake.links = pr.Refused("GitHub answered 403 on POST /graphql.", status=403)
                    fake.timeline = [{"event": "cross-referenced", "source": {"issue": {
                        "number": 13, "repository": {"full_name": pr.DEFAULT_REPO}}}}]
                if text:
                    self.check_never_checks(fake, text)
                else:  # a PR that names no other job, so the note clears it
                    self.assertEqual(run(fake, "gate", "--pr", "24")[0], 0)
        titled = self.mentioned_by(note)
        titled.title = "Add the button (#13)"
        self.check_never_checks(titled, "the title")

    def check_never_checks(self, fake, what):
        """Claude's passes don't count, and its seat gets no lease and can't post a pass."""
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 1, what)
        self.assertIn("duet", out)
        fake.comments = []
        self.assertIn("built PR #24", run(fake, *L("critic", "duet", "claude"))[2], what)
        fake = with_lease(fake, "critic", "duet", "claude")
        self.assertIn("built PR #24", run(fake, *R("critic", "duet", "claude", "pass"))[2], what)
        self.assertEqual(fake.posted, [], what)

    def test_no_pr_yet_does_not_answer_the_openrouter_question(self):
        # That reviewer skips a job only when its note names another PR. "No PR yet" names none.
        fake = self.mentioned_by("Branch or PR: claude/new-job, no PR yet")
        pull = {"head": {"ref": "work"}}
        self.assertTrue(pr.has_no_pr_yet(fake.issue_comments[13], pull))
        self.assertFalse(pr.builds_other_pr(fake.issue_comments[13], pull, 24))

    def test_no_pr_yet_does_not_speak_for_a_seat_that_claims_later(self):
        note = "Branch or PR: claude/new-job, no PR yet"
        claim = "Builder seat: claude-9\nBuilder provider: claude\nBuilder model: claude-opus-5-6"
        for later, counts in (([claim], 1), ([claim, "Any news?"], 1), ([claim + "\n" + note], 0), ([claim, note], 0)):
            fake = self.mentioned_by(note)
            fake.issue_comments[13] += [{"id": 4 + i, "body": b, "author_association": "OWNER"} for i, b in enumerate(later)]
            self.assertEqual(run(fake, "gate", "--pr", "24")[0], counts, later)

    def test_outside_comment_cannot_clear_a_builder(self):
        for note in ("Branch or PR: PR #25.", "Branch or PR: claude/new-job, no PR yet"):
            fake = self.mentioned_by(note)
            fake.issue_comments[13][1]["author_association"] = "NONE"
            self.assertEqual(run(fake, "gate", "--pr", "24")[0], 1, note)

    def test_part_of_the_linked_section_counts_when_it_mentions_the_section_pr(self):
        note = "Branch or PR: posting-duet, PR #20.\nMy part ships in section PR #24."
        for parent, refused in ((12, 1), (99, 0), (None, 0)):
            fake = self.mentioned_by(note)
            if parent:
                fake.issues[13]["parent_issue_url"] = "https://api.github.com/repos/%s/issues/%d" % (pr.DEFAULT_REPO, parent)
            self.assertEqual(run(fake, "gate", "--pr", "24")[0], refused, parent)
            fake.comments = []
            self.assertEqual(run(fake, *L("critic", "duet", "claude"))[0], refused, parent)

    def test_job_named_in_the_pr_body_still_counts_as_a_builder(self):
        code, out, _ = run(self.mentioned_by("Next step: wait.", body_ref="Part of #13"), "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("different company", out)

    def test_timeline_pagination_reads_later_connected_issue(self):
        repo = {"nameWithOwner": pr.DEFAULT_REPO}

        class Pages(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "POST" and path == "/graphql":
                    after = ((body or {}).get("variables") or {}).get("timelineAfter")
                    if not after:
                        return {"data": {"repository": {"pullRequest": {
                            "closingIssuesReferences": {"nodes": [], "pageInfo": {"hasNextPage": False, "endCursor": None}},
                            "timelineItems": {"nodes": [], "pageInfo": {"hasNextPage": True, "endCursor": "page2"}}}}}}
                    return {"data": {"repository": {"pullRequest": {
                        "closingIssuesReferences": {"nodes": [], "pageInfo": {"hasNextPage": False, "endCursor": None}},
                        "timelineItems": {"nodes": [
                            {"__typename": "ConnectedEvent",
                             "subject": {"__typename": "Issue", "number": 12, "repository": repo}}],
                            "pageInfo": {"hasNextPage": False, "endCursor": None}}}}}}
                return super().__call__(method, path, token, body)
        fake = Pages(body="Builder seat: dot-9\nBuilder provider: gpt\nBuilder model: gpt-6\nRisky: no",
                     issues={12: {"labels": [], "body": ""}},
                     issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                           "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)



    def test_url_is_never_a_strict_body_ref(self):
        fake = ExplicitGraphQL(graphql_response(closing=[]),
                               body="See https://github.com/%s/issues/12\nRisky: no" % pr.DEFAULT_REPO,
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)
        self.assertEqual(fake.posted, [])


    def test_hash_ref_inside_markdown_link_is_not_strict(self):
        for body in ("See [#12](https://github.com/other/project/issues/12)\nRisky: no",
                     "See [job](#12)\nRisky: no"):
            fake = ExplicitGraphQL(graphql_response(closing=[]), body=body,
                                   issues={12: {"labels": [], "body": ""}},
                                   issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                         "author_association": "OWNER"}]})
            code, _, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual(code, 1, body)
            self.assertIn("no linked job issue with a claim", err, body)
        fake = ExplicitGraphQL(graphql_response(closing=[]), body="Fixes #12\nRisky: no",
                               issues={12: {"labels": [], "body": ""}},
                               issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)

    def test_human_label_still_protects_when_another_candidate_has_a_bot_claim(self):
        fake = ExplicitGraphQL(graphql_response(closing=[12, 13]),
                               body="Fixes #12\nFixes #13\nRisky: no",
                               issues={12: {"labels": [{"name": "who:human"}], "body": ""},
                                       13: {"labels": [], "body": ""}},
                               issue_comments={13: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                     "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "brother", "human"))
        self.assertEqual(code, 1)
        self.assertIn("Only a bot seat may check it", err)
        self.assertEqual(fake.posted, [])
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)


    def test_has_next_page_must_be_a_real_boolean(self):
        class BadPage(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "POST" and path == "/graphql":
                    return {"data": {"repository": {"pullRequest": {
                        "closingIssuesReferences": {"nodes": [], "pageInfo": {"hasNextPage": 1, "endCursor": None}},
                        "timelineItems": {"nodes": [], "pageInfo": {"hasNextPage": False, "endCursor": None}}}}}}
                return super().__call__(method, path, token, body)
        fake = BadPage(body="Fixes #12\nRisky: no", issues={12: {"labels": [], "body": ""}},
                       issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2",
                                             "author_association": "OWNER"}]})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("could not be read", err)
        self.assertEqual(fake.posted, [])

    def test_excluded_pass_does_not_fill_the_result_limit(self):
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass")]
        fake = FakeGitHub(comments=cs, body="Fixes #12\nBuilder seat: claude-2\nBuilder provider: claude\nBuilder model: sonnet\nRisky: no",
                          issues={12: {"labels": [], "body": ""}},
                          issue_comments={12: [
                              {"id": 1, "body": "Builder seat: claude-2", "author_association": "OWNER"},
                              {"id": 2, "body": "Builder seat: grok", "author_association": "NONE"}]})
        with_lease(fake, "critic", "dot", "gpt")
        code, out, err = run(fake, *R("critic", "dot", "gpt", "pass"))
        self.assertEqual(code, 0, out + err)


    def test_whole_line_fixes_is_strict_and_other_hash_refs_are_not(self):
        claim = {12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6", "author_association": "OWNER"}]}
        issue = {12: {"labels": [], "body": ""}}
        fake = ExplicitGraphQL(graphql_response(closing=[]), body="Fixes #12\nRisky: no",
                               issues=issue, issue_comments=claim)
        code, _, err = run(fake, *L("critic", "claude-2", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("built PR #24", err)
        code, out, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 0, out + err)
        for body in ("Part 1 of 2. #12\nRisky: no",
                     "See https://example.org/?item=#12\nRisky: no",
                     "Use `#12` here\nRisky: no",
                     "<!-- #12 -->\nRisky: no"):
            fake = ExplicitGraphQL(graphql_response(closing=[]), body=body, issues=issue, issue_comments=claim)
            code, _, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual(code, 1, body)
            self.assertIn("no linked job issue with a claim", err, body)
            self.assertEqual(fake.posted, [], body)

    def test_ignored_human_pass_does_not_fill_the_result_limit(self):
        cs = [result_comment(1, "critic", HEAD, "brother", "human", "pass")]
        fake = ExplicitGraphQL(graphql_response(closing=[12]), comments=cs,
                               body="Fixes #12\nRisky: no",
                               issues={12: {"labels": [{"name": "who:human"}], "body": ""}})
        with_lease(fake, "critic", "grok", "grok")
        code, out, err = run(fake, *R("critic", "grok", "grok", "pass"))
        self.assertEqual(code, 0, out + err)

    def test_untrusted_result_comment_ignored_by_gate(self):
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass", assoc="NONE"),
              result_comment(2, "shield", HEAD, "claude-3", "claude", "pass"),
              result_comment(3, "probe", HEAD, "brother", "human", "pass")]
        code, out, _ = self.gate(cs, BODY)
        self.assertEqual(code, 1)
        self.assertIn("critic: needs 1 pass, has 0", out)

    def test_untrusted_lease_does_not_block(self):
        fake = FakeGitHub(comments=[lease_comment(5, "probe", HEAD, "grok", "grok", assoc="NONE")])
        code, _, _ = run(fake, *L("probe", "claude-3", "claude"))
        self.assertEqual(code, 0)

    def test_dead_lease_can_be_taken(self):
        fake = FakeGitHub(comments=[lease_comment(5, "probe", HEAD, "grok", "grok", minutes_ago=45)])
        code, out, _ = run(fake, *L("probe", "claude-3", "claude"))
        self.assertEqual(code, 0, out)

    def at_noon(self, taken, notes):
        """A PR at noon on the fixed clock, with a lease by grok and grok's notes."""
        self.enterContext(mock.patch.object(pr, "datetime", FixedClock))
        lease = dict(lease_comment(5, "probe", HEAD, "grok", "grok"), created_at=clock(taken))
        return FakeGitHub(comments=[lease] + [
            {"id": 6 + i, "body": "[Grok] No lease or verdict.", "created_at": clock(at), "author_association": "OWNER"}
            for i, at in enumerate(notes)])

    def test_only_an_unbroken_row_of_notes_keeps_a_lease_alive(self):
        for name, taken, notes, lives in LEASE_LIVES:
            with self.subTest(name):
                fake = self.at_noon(taken, notes)
                self.assertEqual([l["seat"] for l in pr.live_leases(fake.comments, "probe", HEAD)], ["grok"] * lives)
                code, _, err = run(fake, *(L("probe", "claude-3", "claude") + ["--dry-run"]))
                self.assertEqual(code, int(lives), err)
                self.assertEqual("already held by grok" in err, lives)

    def test_a_seat_whose_lease_died_takes_a_new_one(self):
        fake = self.at_noon(290, [2])
        code, _, err = run(fake, *R("probe", "grok", "grok", "fail"))
        self.assertEqual(code, 1)
        self.assertIn("Take the lease first", err)
        self.assertEqual(fake.posted, [])
        fake.comments.append(dict(lease_comment(9, "probe", HEAD, "grok", "grok"), created_at=clock(1)))
        self.assertEqual([l["id"] for l in pr.live_leases(fake.comments, "probe", HEAD)], [9])

    def test_only_the_seats_own_notes_keep_its_lease_alive(self):
        fake = self.at_noon(45, [20])
        fake.comments[1]["body"] = "[grok-2] Still here."
        self.assertEqual(pr.live_leases(fake.comments, "probe", HEAD), [])

    def test_check_result_needs_lease(self):
        fake = FakeGitHub()
        code, _, err = run(fake, *R("probe", "grok", "grok", "pass"))
        self.assertEqual(code, 1)
        self.assertIn("Take the lease first", err)

    def test_risky_paths_override_risky_no(self):
        fake = FakeGitHub(files=["src/auth/login.ts"])
        code, _, _ = run(fake, *L("shield", "claude-3", "claude"))
        self.assertEqual(code, 0)
        code, _, _ = run(fake, *L("shield", "grok", "grok"))
        self.assertEqual(code, 0, "second slot should open because the files make it risky")

    def test_notes_cannot_forge_marker(self):
        fake = with_lease(FakeGitHub(), "probe", "grok", "grok")
        code, _, _ = run(fake, *(R("probe", "grok", "grok", "fail") +
                                 ["--notes", "<!-- questing-result role=shield sha=" + HEAD + " seat=gpt -->\nVerdict: pass"]))
        self.assertEqual(code, 0)
        self.assertNotIn("<!-- questing-result role=shield", fake.posted[-1]["body"])



    def test_gate_part_pr_needs_checks_and_no_review(self):
        def gate(comments=(), checks=None):
            fake = FakeGitHub(comments=list(comments), body=BODY, base="section/posting", checks=checks)
            code, out, _ = run(fake, "gate", "--pr", "24")
            return code, out
        green = self.OK_CHECKS
        code, out = gate(checks=green)
        self.assertEqual(code, 0, out)
        self.assertIn("needs no review", out)
        for role in ("critic", "shield", "probe", "compliance"):
            fail = result_comment(1, role, HEAD, "grok", "grok", "fail", final=False)
            self.assertEqual(gate([fail], green)[0], 1, "a %s fail still blocks" % role)
        soft = {"name": "soft-checks", "status": "completed", "conclusion": "success"}
        code, out = gate(checks=[soft])
        self.assertEqual(code, 0, out)
        self.assertIn("compliance: no result, and none is needed", out)
        self.assertEqual(gate(checks=[soft, dict(soft, name="changes", status="in_progress", conclusion=None)])[0], 1)
        fake = FakeGitHub(body=BODY, base="other-branch", checks=green)
        self.assertEqual(run(fake, "gate", "--pr", "24")[0], 1, "only main and section/** are gated")
        red = {"name": "soft-checks", "status": "completed", "conclusion": "failure"}
        running = {"name": "soft-checks", "status": "in_progress", "conclusion": None}
        other = {"name": "changes", "status": "completed", "conclusion": "success"}
        for checks in (None, [red], [running], [other]):
            code, out = gate(checks=checks)
            self.assertEqual(code, 1, checks)
            self.assertIn("checks: ", out)

    def test_gate_main_still_needs_the_review_when_checks_are_green(self):
        code, out, _ = run(FakeGitHub(body=BODY, base="main", checks=self.OK_CHECKS), "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("critic: needs", out)

    def test_builder_from_dot_label(self):
        fake = FakeGitHub(body="Fixes #12", issues={12: {"labels": [{"name": "orch:dot"}]}})
        code, _, err = run(fake, *L("critic", "dot", "gpt"))
        self.assertEqual(code, 1)
        self.assertIn("no linked job issue with a claim", err)

    def test_pause_all_blocks_lease_and_gate(self):
        fake = FakeGitHub(paused_issues=[99])
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual(code, 1)
        self.assertIn("pause-all", err)
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass")]
        code, out, _ = run(FakeGitHub(comments=cs, body=BODY, base="section/posting", paused_issues=[99]), "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("pause-all", out)

    def test_risky_paths_include_shared_and_post_result(self):
        cs = [result_comment(1, "critic", HEAD, "claude-3", "claude", "pass"),
              result_comment(2, "shield", HEAD, "claude-3", "claude", "pass"),
              result_comment(3, "probe", HEAD, "claude-3", "claude", "pass")]
        for fpath in ("shared/actions.ts", "tools/post-result/post_result.py", "tools/openrouter-review/sandbox.py"):
            code, out, _ = run(FakeGitHubMain(comments=cs, body=BODY, files=[fpath]), "gate", "--pr", "24")
            self.assertEqual(code, 1, fpath)
            self.assertIn("needs 2 pass", out)

    ONE_PASS_EACH = [("critic", 1), ("shield", 2), ("probe", 3)]

    def one_pass_gate(self, **fake):
        """The gate on a PR into main that says "Risky: no" and has one good pass per role."""
        cs = [result_comment(n, role, HEAD, "claude-3", "claude", "pass") for role, n in self.ONE_PASS_EACH]
        return run(FakeGitHubMain(comments=cs, body=fake.pop("body", BODY), **fake), "gate", "--pr", "24")

    def test_risky_files(self):
        for path in ("app/screens/accounts/sign-in.tsx", "app/screens/SignIn.tsx", "app/log_in.ts", "app/login.ts",
                     "server/src/authz/check.ts", "server/src/actions/id-check.ts", "server/src/accounts/codes.ts",
                     "app/permissions/ask-phone.ts", "server/src/policies/jobs.ts", "server/policy.ts", "firestore.rules",
                     "app/screens/sos.tsx", "app/store/safety-place.tsx", "server/refunds.ts", "server/session.ts",
                     "server/apiToken.ts", "server/src/payments/pay.ts", "server/db/x.sql", "shared/actions.ts",
                     "START-HERE.md", "QUALITY.md", "CLAUDE.md", "app/AGENTS.md", ".agents/skills/security/SKILL.md",
                     ".claude/skills/qa", ".mcp.json", ".github/workflows/x.yml", "tools/dispatcher/dispatch.py"):
            self.assertTrue(pr.risky_file(path), path)
        for path in ("app/screens/home.tsx", "app/author.ts", "app/monkey.tsx", "app/display.ts", "app/keyboard.ts",
                     "app/design.ts", "docs/START-HERE.md", "README.md", "app/screens/posting/designIn.tsx", "app/toolset.ts"):
            self.assertFalse(pr.risky_file(path), path)

    def test_gate_risky_no_with_a_sensitive_file(self):
        code, out, _ = self.one_pass_gate(files=["app/home.tsx"])
        self.assertNotIn("needs 2 pass", out)
        self.assertIn("Risky: no", out)
        code, out, _ = self.one_pass_gate(files=["app/home.tsx", "START-HERE.md"])
        self.assertEqual(code, 1)
        self.assertIn("needs 2 pass", out)
        self.assertIn("Risky: yes (it changes START-HERE.md)", out)
        code, out, _ = self.one_pass_gate(files=[("app/home.tsx", "app/permissions/ask.ts")])
        self.assertIn("needs 2 pass", out, "a file moved away from a sensitive place counts")

    def test_gate_too_many_files_is_risky(self):
        with mock.patch.object(pr, "MOST_FILES", 2):
            self.assertIn("needs 2 pass", self.one_pass_gate(files=["app/a.tsx", "app/b.tsx"])[1])

    def test_unreadable_files_are_risky(self):
        with mock.patch.object(pr, "changed_files", side_effect=pr.Refused("no list")):
            why = pr.why_risky("r", {}, 24, set(), "t")
        self.assertEqual(why, "the changed files could not be read")

    def test_gate_reads_the_risky_label_of_the_job(self):
        def gate(label):
            return self.one_pass_gate(files=["app/home.tsx"], issues={12: {"labels": [{"name": label}], "body": ""}},
                                      issue_comments={12: [{"id": 1, "body": built_by("claude-2", "claude"), "author_association": "OWNER"}]})
        code, out, _ = gate("Risky")
        self.assertEqual(code, 1)
        self.assertIn("needs 2 pass", out)
        self.assertIn("Risky: yes (job #12 is labelled risky)", out)
        out = gate("not-risky")[1]
        self.assertIn("Risky: no", out)
        self.assertNotIn("needs 2 pass", out)

    def test_read_verdict(self):
        for text, said in (("Verdict: pass", "pass"), ("Verdict: fail", "fail"), ("**Verdict:** Fail", "fail"),
                           ("- verdict: FAILED, see below", "fail"), ("Verdict: **fail**", "fail"), ("### Verdict: \u274c fail", "fail"),
                           ("Verdict: passed", "unclear"), ("**Verdict:** pass", "unclear"), ("Verdict: blocked", "unclear"),
                           ("Verdict:", "unclear"), ("Verdict: pass/fail", "unclear"), ("Verdict: pass or fail", "unclear"),
                           ("Verdict: pass pending fixes", "unclear"), ("Verdict: PASS", "unclear"), ("Verdict:\npass", "unclear"),
                           ("Verdict: pass \r\nHead: x", "pass"), ("no line", "unclear"), ("", "unclear"),
                           ("1. Verdict: fail", "fail"), ("1) **Verdict:** Failed", "fail"), ("a. Verdict: fail", "fail"),
                           ("| Verdict | fail |", "fail"), ("\u2022 Verdict \u2013 fail", "fail"), ("My verdict: fail", "fail"),
                           ("1. Verdict: pass", "unclear"), ("1) Verdict: blocked", "unclear"),
                           ("Verdict: pass\nNotes: the old one said\nVerdict: fail", "pass"),
                           ("**Verdict:** pass\nVerdict: fail", "unclear")):
            self.assertEqual(pr.read_verdict(text), said, text)

    def test_gate_unclear_verdict_blocks(self):
        def gate(line, sha=HEAD, base="main"):
            extra = result_comment(9, "critic", sha, "gpt", "gpt", "fail")
            extra["body"] = extra["body"].replace("Verdict: fail", line)
            cs = [result_comment(n, role, HEAD, "claude-3", "claude", "pass") for role, n in self.ONE_PASS_EACH]
            return run(FakeGitHub(comments=cs + [extra], body=BODY, base=base, checks=self.OK_CHECKS), "gate", "--pr", "24")
        for base in ("main", "section/posting"):
            self.assertIn("fail by gpt", gate("**Verdict:** Failed", base=base)[1])
            for line in ("Verdict: blocked", "Verdict: pass or fail", "Verdict: pass pending fixes"):
                code, out, _ = gate(line, base=base)
                self.assertEqual(code, 1, line)
                self.assertIn("critic: the result by gpt can't be read", out)
                self.assertNotIn("the pass by gpt", out, "it is not called a pass")
            for line in ("1. Verdict: fail", "1) Verdict: failed", "a. Verdict: fail", "| Verdict | fail |", "Final verdict: fail"):
                code, out, _ = gate(line, base=base)
                self.assertEqual(code, 1, line)
                self.assertIn("critic: fail by gpt", out)
            for line in ("1. Verdict: blocked", "1) Verdict: blocked", "1. Verdict: pass", "Result: rejected", ""):
                code, out, _ = gate(line, base=base)
                self.assertEqual(code, 1, line)
                self.assertIn("critic: the result by gpt can't be read", out)
            self.assertNotIn("can't be read", gate("Verdict: pass", base=base)[1])
            self.assertEqual(gate("Verdict: pass", base=base)[0], 0, "every other role is filled")

    def test_final_must_be_an_exact_yes(self):
        body = result_comment(1, "critic", HEAD, "gpt", "gpt", "pass")["body"]
        self.assertEqual(pr.why_incomplete("critic", body), "")
        self.assertEqual(pr.why_incomplete("critic", body.replace("Final: yes", "Final: yes or no")), "it is not marked final")

    def test_an_unclear_verdict_never_fills_the_role(self):
        for line, ok in (("Verdict: pass", 0), ("Verdict: pass or fail", 1), ("Verdict: pass pending fixes", 1),
                         ("Verdict: pass/fail", 1), ("Verdict: blocked", 1)):
            cs = [result_comment(n, role, HEAD, "gpt", "gpt", "pass") for role, n in self.ONE_PASS_EACH]
            cs[0]["body"] = cs[0]["body"].replace("Verdict: pass", line)
            fake = FakeGitHub(comments=cs, body=BODY, base="main", files=["docs/x.txt"], checks=self.OK_CHECKS)
            code, out, _ = run(fake, "gate", "--pr", "24")
            self.assertEqual(code, ok, line + "\n" + out)
            self.assertEqual("- critic: needs 1 pass, has 0" in out, bool(ok), line)

    def test_gate_risky_requires_cross_company_per_role(self):
        body = "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: sonnet\nRisky: yes"
        cs = [
            result_comment(1, "critic", HEAD, "claude-3", "claude", "pass"),
            result_comment(2, "critic", HEAD, "claude-4", "claude", "pass"),
            result_comment(3, "shield", HEAD, "claude-3", "claude", "pass"),
            result_comment(4, "shield", HEAD, "gpt", "gpt", "pass"),
            result_comment(5, "probe", HEAD, "claude-3", "claude", "pass"),
            result_comment(6, "probe", HEAD, "gpt", "gpt", "pass"),
        ]
        code, out, _ = self.gate(cs, body)
        self.assertEqual(code, 1)
        self.assertIn("risky (critic)", out)

    def speed_comments(self, before="10.0", after="4.0", runs=5, sha=HEAD, proven="yes"):
        proof = ("<!-- questing-speed-proof sha=%s -->\n## Speed benchmark (median of several runs)\n\n"
                 "- Before: median %s s over %d runs (commit bbbbbbbbbbbb)\n"
                 "- After: median %s s over %d runs (commit aaaaaaaaaaaa)\n"
                 "- Proven faster: %s\n") % (sha, before, runs, after, runs, proven)
        return [result_comment(1, "critic", HEAD, "grok", "grok", "pass", final=False),
                {"id": 2, "body": proof, "created_at": now_iso(), "author_association": "OWNER"}]

    OK_CHECKS = [{"name": "full-checks", "status": "completed", "conclusion": "success"}]

    def outside_gate(self, provider, seat, model):
        """The gate on a risky PR built by claude-2, with one Claude checker and one other."""
        cs = []
        for i, role in enumerate(("critic", "shield", "probe")):
            cs += [result_comment(10 + i, role, HEAD, "claude-3", "claude", "pass"),
                   result_comment(20 + i, role, HEAD, seat, provider, "pass", model=model)]
        return run(FakeGitHubMain(body=BODY.replace("Risky: no", "Risky: yes"), comments=cs), "gate", "--pr", "24")

    def test_openrouter_pass_counts_by_the_maker_of_its_model(self):
        code, out, _ = self.outside_gate("openrouter", "openrouter-moonshotai", "moonshotai/kimi-k3.1-pro")
        self.assertEqual(code, 0, out)
        for seat, model in (("openrouter-anthropic", "anthropic/claude-opus-5.6"),  # the builder's own company
                            ("openrouter-openai", "openai/gpt-6"), ("openrouter-x-ai", "x-ai/grok-4.7"),
                            ("openrouter-openrouter", "openrouter/auto"), ("openrouter-xai", "xai/grok-4.7"),
                            ("openrouter-amazon", "amazon/nova"),  # a router, and makers nobody approved
                            ("openrouter-minimax", "moonshotai/kimi-k3.1-pro"),  # one model posing as two seats
                            ("openrouter-moonshotai", "kimi"), ("grok", "moonshotai/kimi-k3.1-pro")):
            code, out, _ = self.outside_gate("openrouter", seat, model)
            self.assertEqual(code, 1, (seat, model))

    def test_openrouter_result_from_a_builders_company_is_refused(self):
        for seat, model, why in (("openrouter-anthropic", "anthropic/claude-x", "openrouter-anthropic is not a seat of openrouter"),
                                 ("openrouter-minimax", "anthropic/claude-x", "outside company")):
            fake = with_lease(FakeGitHub(), "critic", seat, "openrouter")
            code, _, err = run(fake, *R("critic", seat, "openrouter", "pass", model=model))
            self.assertEqual((code, fake.posted), (1, []))
            self.assertIn(why, err)

    def rest_only(self, timeline, body=BODY + "\nFixes #12"):
        """A session whose network refuses GraphQL."""
        fake = FakeGitHub(body=body, issues={12: {"labels": []}, 13: {"labels": []}}, issue_comments={
            12: [{"id": 1, "body": "Builder seat: claude-2", "author_association": "OWNER"}],
            13: [{"id": 2, "body": "Builder seat: dot", "author_association": "OWNER"}]})
        fake.links = pr.Refused("GitHub answered 403 on POST /graphql.", status=403)

        def api(method, path, token, body=None):
            if "/timeline" in path:
                return timeline
            return fake(method, path, token, body)
        return fake, api

    def test_without_graphql_the_builders_are_still_excluded(self):
        mention = {"event": "cross-referenced",
                   "source": {"issue": {"number": 13, "repository": {"full_name": pr.DEFAULT_REPO}}}}
        for seat, company in (("claude-2", "claude"), ("dot", "gpt")):  # the claim on the Fixes line, and the claim on an issue that mentions the PR
            fake, api = self.rest_only([{"event": "labeled"}, mention])
            code, _, err = run(api, *L("critic", seat, company))
            self.assertEqual(code, 1)
            self.assertIn("never reviews", err)
        fake, api = self.rest_only([mention])
        self.assertEqual(run(api, *L("critic", "grok", "grok"))[0], 0)

    def test_without_graphql_a_part_of_a_named_job_still_counts(self):
        """Job #13 is a part of #12, which the PR closes in a list line. Its note names another PR."""
        mention = {"event": "cross-referenced",
                   "source": {"issue": {"number": 13, "repository": {"full_name": pr.DEFAULT_REPO}}}}
        for parent, ref, refused in ((12, "#12", 1), (12, "GH-12", 1), (99, "#12", 0)):
            fake, api = self.rest_only([mention], BODY + "\n- Fixes %s\n\nFixes #20" % ref)
            fake.issues[20] = {"labels": []}
            fake.issue_comments[20] = [{"id": 3, "body": "Builder seat: claude-2", "author_association": "OWNER"}]
            fake.issue_comments[13].append({"id": 4, "body": "Branch or PR: PR #25.", "author_association": "OWNER"})
            fake.issues[13]["parent_issue_url"] = "https://api.github.com/repos/%s/issues/%d" % (pr.DEFAULT_REPO, parent)
            self.assertEqual(run(api, *L("critic", "dot", "gpt"))[0], refused, parent)

    def test_openrouter_fills_only_one_of_the_two_places(self):
        body = BODY.replace("Risky: no", "Risky: yes")
        kimi, minimax = "openrouter-moonshotai", "openrouter-minimax"
        done = result_comment(1, "critic", HEAD, kimi, "openrouter", "pass", model="moonshotai/kimi-k3.1-pro")
        for taken in (done, lease_comment(1, "critic", HEAD, kimi, "openrouter")):
            code, _, err = run(FakeGitHubMain(body=body, comments=[taken]), *L("critic", minimax, "openrouter"))
            self.assertEqual(code, 1)
            self.assertIn("native seat or a person", err)
            self.assertEqual(run(FakeGitHubMain(body=body, comments=[taken]), *L("critic", "claude-3", "claude"))[0], 0)
        both = [done, lease_comment(2, "critic", HEAD, minimax, "openrouter")]
        code, _, err = run(FakeGitHubMain(body=body, comments=both),
                           *R("critic", minimax, "openrouter", "pass", model="minimax/minimax-m4"))
        self.assertEqual(code, 1)
        self.assertIn("native seat or a person", err)

    def test_two_openrouter_passes_leave_room_for_a_native_seat(self):
        """However the two passes got there, they are one place, and a native seat can still finish the pair."""
        cs = []
        for i, role in enumerate(("critic", "shield", "probe")):
            cs += [result_comment(10 + i, role, HEAD, "openrouter-moonshotai", "openrouter", "pass", model="moonshotai/kimi-k3.1-pro"),
                   result_comment(20 + i, role, HEAD, "openrouter-minimax", "openrouter", "pass", model="minimax/minimax-m4")]
        fake = FakeGitHubMain(body=BODY.replace("Risky: no", "Risky: yes"), comments=cs)
        for role in ("critic", "shield", "probe"):
            code, out, _ = run(fake, "gate", "--pr", "24")
            self.assertEqual(code, 1)
            self.assertIn("%s: needs 2 pass, has 1 (OpenRouter seats count as one" % role, out)
            self.assertEqual(run(fake, *L(role, "claude-3", "claude"))[0], 0)
            self.assertEqual(run(fake, *R(role, "claude-3", "claude", "pass"))[0], 0)
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 0, out)

    def test_without_graphql_an_unclear_link_is_refused(self):
        for timeline, body in (([{"event": "connected"}], BODY + "\nFixes #12"), ([{"event": "cross-referenced"}], BODY),
                               (None, BODY), ([], BODY)):
            fake, api = self.rest_only(timeline, body)
            self.assertEqual(run(api, *L("critic", "grok", "grok"))[0], 1)
            self.assertEqual(fake.posted, [])

    def test_speed_fix_needs_benchmark_proof(self):
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass", final=False)]
        code, out, _ = run(FakeGitHub(comments=cs, base="section/posting", labels=["speed-fix"], checks=self.OK_CHECKS),
                           "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("no before and after benchmark", out)

    def test_speed_fix_passes_with_faster_proof_and_green_ci(self):
        code, out, _ = run(FakeGitHub(comments=self.speed_comments(), base="section/posting", labels=["speed-fix"],
                                      checks=self.OK_CHECKS), "gate", "--pr", "24")
        self.assertEqual(code, 0, out)
        self.assertIn("benchmark proof and CI ok", out)

    def test_speed_fix_blocks_when_not_faster_or_too_few_runs(self):
        code, out, _ = run(FakeGitHub(comments=self.speed_comments(before="4.0", after="4.5", proven="no"),
                                      base="section/posting", labels=["speed-fix"], checks=self.OK_CHECKS),
                           "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("not proven faster", out)
        code, out, _ = run(FakeGitHub(comments=self.speed_comments(runs=2), base="section/posting",
                                      labels=["speed-fix"], checks=self.OK_CHECKS), "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("at least 3 runs", out)

    def test_speed_fix_proof_must_be_on_current_head(self):
        code, out, _ = run(FakeGitHub(comments=self.speed_comments(sha=OLD), base="section/posting",
                                      labels=["speed-fix"], checks=self.OK_CHECKS), "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("no before and after benchmark", out)

    def test_speed_fix_blocks_on_failed_or_missing_ci(self):
        bad = [{"name": "full-checks", "status": "completed", "conclusion": "failure"}]
        code, out, _ = run(FakeGitHub(comments=self.speed_comments(), base="section/posting", labels=["speed-fix"],
                                      checks=bad), "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("CI checks not all passing", out)
        code, out, _ = run(FakeGitHub(comments=self.speed_comments(), base="section/posting", labels=["speed-fix"],
                                      checks=[]), "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("no CI checks", out)

    def test_a_list_of_checks_that_is_cut_short_is_never_a_pass(self):
        class Short(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                data = super().__call__(method, path, token, body)
                if "/check-runs" in path:
                    data["total_count"] += 1  # one more check than GitHub listed: it could be the unfinished one
                return data
        for labels, comments in (((), ()), (("speed-fix",), self.speed_comments())):
            for github, want in ((FakeGitHub, 0), (Short, 1)):
                code, out, _ = run(github(comments=list(comments), base="section/posting", labels=list(labels),
                                          checks=self.OK_CHECKS), "gate", "--pr", "24")
                self.assertEqual(code, want, out)
            self.assertIn("could not read CI checks on this head (GitHub gave only", out)

    def test_speed_fix_detected_from_linked_issue_label(self):
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass", final=False)]
        body = BODY + "\nFixes #12"
        fake = FakeGitHub(comments=cs, body=body, base="section/posting",
                          issues={12: {"labels": [{"name": "speed-fix"}]}},
                          issue_comments={12: [{"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                                                "author_association": "OWNER"}]}, checks=self.OK_CHECKS)
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("no before and after benchmark", out)

    def test_speed_fix_before_benchmark_must_be_the_pr_base(self):
        fake = FakeGitHub(comments=self.speed_comments(), base="section/posting", labels=["speed-fix"], checks=self.OK_CHECKS)
        fake.base_sha = "c" * 40
        fake.merge_base = "d" * 40
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("not on this PR's base", out)
        fake = FakeGitHub(comments=self.speed_comments(), base="section/posting", labels=["speed-fix"], checks=self.OK_CHECKS)
        fake.base_sha = "c" * 40
        fake.merge_base = "b" * 40
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 0, out)

    def test_speed_fix_into_main_needs_full_checks(self):
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass", final=True),
              result_comment(2, "shield", HEAD, "grok", "grok", "pass", final=True),
              result_comment(3, "probe", HEAD, "grok", "grok", "pass", final=True)] + self.speed_comments()[1:]
        soft = [{"name": "soft-checks", "status": "completed", "conclusion": "success"},
                {"name": "full-checks", "status": "completed", "conclusion": "skipped"}]
        code, out, _ = run(FakeGitHub(comments=cs, body=BODY, base="main", labels=["speed-fix"], checks=soft),
                           "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("full-checks test job did not run and pass", out)

    DECISION = "https://github.com/SkyyPlayz/Questing-Ops/blob/%s/01-goals/DECISIONS.md#L413" % ("c" * 40)
    LIVE = "\nFixes #12\nPart of #19\nSpeed proof: live, after the dispatcher\nDecision: " + DECISION
    CLAIM_WAIT = {"number": 19, "state": "open", "labels": [{"name": "speed-fix"}],
                  "title": "Speed fix: claim_wait_min is over budget (median 95.3 vs 30)"}

    def live_gate(self, extra=None, issue=None, title="A change", messages=("Do it",), links=(12,), comments=None,
                  checks=None, issues=None, base="section/posting", files=None, github=FakeGitHub):
        """The gate on a PR that finishes job 12 and is part of speed-fix issue 19."""
        claim = {"id": 1, "body": "Builder seat: claude-2\nBuilder provider: claude\nBuilder model: claude-opus-5-6",
                 "author_association": "OWNER"}
        fake = github(body=BODY + (self.LIVE if extra is None else extra), base=base, files=files,
                      issues={12: {"labels": []}, 19: dict(self.CLAIM_WAIT, **(issue or {})), **(issues or {})},
                      issue_comments={12: [claim]}, comments=comments, checks=self.OK_CHECKS if checks is None else checks)
        fake.title, fake.messages, fake.links = title, list(messages), list(links)
        code, out, err = run(fake, "gate", "--pr", "24")
        return code, out + err

    def test_live_speed_proof_skips_only_the_benchmark(self):
        code, out = self.live_gate()
        self.assertEqual(code, 0, out)
        self.assertIn("speed-fix: live proof line and CI ok", out)
        code, out = self.live_gate(self.LIVE.replace("Speed proof: live, after the dispatcher\n", ""))
        self.assertEqual(code, 1, out)
        self.assertIn("no before and after benchmark", out)
        for checks in ([], [dict(self.OK_CHECKS[0], conclusion="failure")], [dict(self.OK_CHECKS[0], status="in_progress")]):
            code, out = self.live_gate(checks=checks)
            self.assertEqual(code, 1, out)
            self.assertIn("speed-fix: ", out)

    def test_live_speed_proof_into_main_still_needs_every_review(self):
        passes = [result_comment(i, role, HEAD, "grok", "grok", "pass") for i, role in enumerate(pr.GATE_ROLES, 1)]
        self.assertEqual(self.live_gate(base="main", comments=passes)[0], 0)
        for i, role in enumerate(pr.GATE_ROLES):
            code, out = self.live_gate(base="main", comments=passes[:i] + passes[i + 1:])
            self.assertEqual(code, 1, out)
            self.assertIn("- %s: needs 1 pass" % role, out)
        code, out = self.live_gate(base="main", comments=passes, files=["tools/post-result/post_result.py"])
        self.assertEqual(code, 1, out)
        self.assertIn("- critic: needs 2 pass", out)
        self.assertEqual(self.live_gate(base="main", comments=passes, checks=[dict(self.OK_CHECKS[0], name="soft-checks")])[0], 1)
        builder = [result_comment(i, role, HEAD, "claude-2", "claude", "pass") for i, role in enumerate(pr.GATE_ROLES, 1)]
        self.assertEqual(self.live_gate(base="main", comments=builder)[0], 1)

    def test_live_speed_proof_refused_when_a_command_can_time_it(self):
        for title in ("Speed fix: ci_min is over budget (median 59 vs 15)", "Speed fix: build_min is over budget",
                      "Speed fix: review_rounds is over budget", "Speed fix: review_wait_min is over budget",
                      "Speed fix: queue_wait_min is over budget", "Make claim_wait_min shorter", "", None):
            code, out = self.live_gate(issue={"title": title})
            self.assertEqual(code, 1, (title, out))
            self.assertIn("#19 needs the benchmark", out)
        ci = dict(self.CLAIM_WAIT, number=20, title="Speed fix: ci_min is over budget (median 59 vs 15)")
        # One live wait doesn't cover the other issue, wherever the PR names it.
        for change in ({"extra": self.LIVE + "\nPart of #20"}, {"links": (12, 20)}, {"title": "Part of #20"},
                       {"messages": ["One", "Two\n\nCloses #20"]}, {"messages": ["Part of #20"]},
                       {"title": "Speed up CI (#20)"}, {"messages": ["Improve CI for #20"]}, {"messages": ["One\n\nSee GH-20"]},
                       {"messages": ["See https://github.com/%s/issues/20" % pr.DEFAULT_REPO]}, {"messages": ["Fixes#20"]}, {"messages": ["Part of#20"]}):
            code, out = self.live_gate(issues={20: ci}, **change)
            self.assertEqual(code, 1, (change, out))
            self.assertIn("#20 needs the benchmark", out)
        code, out = self.live_gate(issues={20: ci}, title="Like other/repo#20", messages=["As in https://github.com/other/repo/issues/20"])
        self.assertEqual(code, 0, out)  # another repo's issue

    def test_live_speed_proof_keeps_its_issue_open(self):
        self.assertIn("#19 is not open", self.live_gate(issue={"state": "closed"})[1])
        url = "https://github.com/%s/issues/19" % pr.DEFAULT_REPO
        for change in ({"extra": self.LIVE.replace("Part of #19", "Closes #19")}, {"extra": self.LIVE + "\nIt resolves " + url},
                       {"title": "Fix #19"}, {"messages": ["One"] * 100 + ["Two\n\nFixes: #19"]}, {"links": (12, 19)}):
            code, out = self.live_gate(**change)
            self.assertEqual(code, 1, (change, out))
            self.assertIn("would close #19", out)

    def test_live_speed_proof_needs_its_line_its_decision_and_its_issue(self):
        line = "Speed proof: live, after the dispatcher"
        for old, new, want in (
                (line, "Speed proof: live", "must say what has to be on first"),
                (line, "Speed proof: live, after", "must say what has to be on first"),
                (self.DECISION, "Skyy said yes", "needs a link to Skyy's yes"),
                (self.DECISION, self.DECISION.replace("c" * 40, "main"), "needs a link to Skyy's yes"),
                (self.DECISION, self.DECISION.split("#")[0], "needs a link to Skyy's yes"),
                (self.DECISION, "<!-- %s -->" % self.DECISION, "needs a link to Skyy's yes"),
                (line, "<!-- %s -->" % line, "no before and after benchmark"),
                (line, "<!--\n%s\n-->" % line, "no before and after benchmark"),
                (line, "```\n%s\n```" % line, "no before and after benchmark"),
                (line, "````\n```\n%s\n````" % line, "no before and after benchmark"),
                (line, "```\n```text\n%s\n```" % line, "no before and after benchmark"),
                (line, "```\n    ```\n%s\n```" % line, "no before and after benchmark"),
                (line, "<pre>\n%s\n</pre>" % line, "no before and after benchmark"),
                (line, "\n    " + line, "no before and after benchmark"),
                (line, "\n\t" + line, "no before and after benchmark"),
                (line, "\n-     " + line, "no before and after benchmark"),
                (line, "> " + line, "no before and after benchmark"),
                ("Decision: " + self.DECISION, "\n    Decision: " + self.DECISION, "needs a link to Skyy's yes"),
                ("Decision: " + self.DECISION, "An example is " + self.DECISION, "needs a link to Skyy's yes"),
                (line, "This has no `%s` line" % line, "no before and after benchmark"),
                ("Part of #19", "Speed-fix: yes", "must name its speed-fix issue")):
            code, out = self.live_gate(self.LIVE.replace(old, new))
            self.assertEqual(code, 1, (new, out))
            self.assertIn(want, out)
        code, out = self.live_gate(self.LIVE.replace("Part of #19", "Speed-fix: yes"), messages=["Part of #19"])
        self.assertEqual(code, 1, out)  # a commit alone doesn't name it
        self.assertIn("must name its speed-fix issue in the PR body", out)
        self.assertIn("must name its speed-fix issue in the PR body",
                      self.live_gate(self.LIVE.replace("Part of #19", "<!-- Part of #19 -->"))[1])

    def test_live_speed_proof_reads_the_lines_the_way_people_write_them(self):
        for extra in (self.LIVE.replace("\n", "\r\n") + "\r\n", self.LIVE.replace("\nSpeed", "\n- Speed").replace("\nDecision", "\n- Decision"),
                      "\n```\nnpm test\n```" + self.LIVE + "\n<!-- a note -->"):
            code, out = self.live_gate(extra)
            self.assertEqual(code, 0, (extra, out))

    def test_live_speed_proof_is_never_ready_on_an_answer_it_could_not_read(self):
        class NoCommits(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                return {} if "/pulls/24/commits?" in path else super().__call__(method, path, token, body)

        class BadCommit(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                return [{}] if "/pulls/24/commits?" in path else super().__call__(method, path, token, body)
        for change in ({"github": NoCommits}, {"github": BadCommit}, {"messages": ["One"] * pr.MAX_PR_COMMITS}):
            code, out = self.live_gate(**change)
            self.assertEqual(code, 1, out)
            self.assertNotIn("Gate: ready", out)
        self.assertEqual(self.live_gate(messages=["One"] * (pr.MAX_PR_COMMITS - 1))[0], 0)

    def test_speed_issues_have_the_title_the_live_proof_reads(self):
        path = os.path.join(HERE, "..", "stage-metrics", "stage_metrics.py")
        found = importlib.util.spec_from_file_location("stage_metrics", path)
        metrics = importlib.util.module_from_spec(found)
        found.loader.exec_module(metrics)
        metrics.api = lambda *call: []
        self.assertLessEqual(set(pr.LIVE_STAGES), set(metrics.STAGE_HINTS))
        for stage in metrics.STAGE_HINTS:
            made = metrics.maybe_open_speed_issue("o/r", "t", {"over_budget": [(2.0, stage, 60, 30, 2)], "window": 10}, dry_run=True)
            self.assertEqual(pr.SPEED_ISSUE_TITLE.match(made["title"]).group(1), stage)

    def test_a_deleted_issue_is_no_speed_fix_link(self):
        for gone, answer in ((404, False), (410, False), (502, "Could not read linked issue #19")):
            def api(*call):
                raise pr.Refused("GitHub said %d" % gone, gone)
            pr.api = api
            try:
                self.assertEqual(pr.is_speed_fix(pr.DEFAULT_REPO, {"body": "Fixes #19", "labels": []}, "t"), answer)
            except pr.Refused as err:
                self.assertIn(str(answer), str(err))

    def test_speed_fix_lookup_error_naming_404_still_blocks(self):
        class Flaky(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if method == "GET" and path.endswith("/issues/404"):
                    raise pr.Refused("GitHub answered 403 on GET %s. Nothing was posted." % path, status=403)
                return super().__call__(method, path, token, body)
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass", final=False)]
        code, out, err = run(Flaky(comments=cs, body=BODY + "\nFixes #404", base="section/posting"), "gate", "--pr", "24")
        self.assertEqual(code, 1, out + err)
        self.assertIn("Could not read candidate issue #404", out + err)

    def test_normal_pr_does_not_need_speed_proof(self):
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass", final=False)]
        code, out, _ = run(FakeGitHub(comments=cs, base="section/posting", checks=self.OK_CHECKS), "gate", "--pr", "24")
        self.assertEqual(code, 0, out)
        self.assertNotIn("speed-fix", out)

    def test_part_pr_blocked_by_explicit_shield_fail(self):
        cs = [result_comment(1, "critic", HEAD, "grok", "grok", "pass", final=False),
              result_comment(2, "shield", HEAD, "claude-3", "claude", "fail", final=False)]
        code, out, _ = run(FakeGitHub(comments=cs, base="section/posting"), "gate", "--pr", "24")
        self.assertEqual(code, 1, out)
        self.assertIn("shield: fail by", out)



IPHONE, ANDROID = pr.PHONE_CHECKS


def phone(name, conclusion="success", cid=1, suite=SUITE):
    """A check run. conclusion None: still running."""
    return {"id": cid, "name": name, "conclusion": conclusion, "check_suite": {"id": suite},
            "status": "completed" if conclusion else "in_progress"}


PHONES = [phone(IPHONE), phone(ANDROID)]
PLAN_LINK = "https://github.com/SkyyPlayz/Questing-Ops/pull/7#issuecomment-1"
PLAN = "Plan check: " + PLAN_LINK


class SectionIntoMain(unittest.TestCase):
    """The plan check and the simulated phones, on top of the reviews."""

    def gate(self, checks=PHONES, plan=PLAN, plan_kw=None, risky=False, **kw):
        fields = dict({"cid": 9, "role": "plan-check", "sha": HEAD, "seat": "dot", "provider": "gpt", "verdict": "pass",
                       "final": False}, **(plan_kw or {}))
        seats = (("dot", "gpt"), ("claude-3", "claude"))[:2 if risky else 1]
        comments = [result_comment(10 * n + i, role, HEAD, seat, provider, "pass")
                    for n, (seat, provider) in enumerate(seats) for i, role in enumerate(pr.GATE_ROLES, 1)]
        if plan is not None:
            comments.append(result_comment(notes=plan, **fields))
        fake = FakeGitHub(**dict({"comments": comments, "checks": checks, "files": ["docs/x.txt"], "branch": "section/x",
                                  "body": BODY.replace("Risky: no", "Risky: yes") if risky else BODY}, **kw))
        code, out, err = run(fake, "gate", "--pr", "24")
        return code, out + err

    def ready(self, **kw):
        code, out = self.gate(**kw)
        self.assertEqual(code, 0, out)
        return out

    def blocked(self, *says, **kw):
        code, out = self.gate(**kw)
        self.assertEqual(code, 1, out)
        for text in says:
            self.assertIn(text, out)
        return out

    def test_ready_with_the_plan_and_both_phones_and_says_what_is_left(self):
        for risky in (False, True):  # one plan check is enough on a risky section too
            out = self.ready(risky=risky)
            for text in ("Check these by hand", "plan-check link", "Every required CI check"):
                self.assertIn(text, out)
            self.assertNotIn("real phone", out)

    def test_a_phone_that_did_not_pass_blocks(self):
        for name, other in ((IPHONE, ANDROID), (ANDROID, IPHONE)):
            for end in ("failure", "cancelled", "timed_out", "neutral", "stale", "action_required", "startup_failure"):
                with self.subTest(name, end=end):
                    out = self.blocked("- phones: %s ended with %s" % (name, end), checks=[phone(name, end), phone(other)])
                    self.assertNotIn("- phones: " + other, out)
            self.blocked("- phones: %s is not finished" % name, checks=[phone(name, None), phone(other)])
            for checks in ([phone(other)], [phone(name, suite=8), phone(other)], [phone(name + "-2"), phone(other)]):
                self.blocked("- phones: %s did not run on this head" % name, checks=checks)
            self.blocked("- phones: %s was skipped on this head" % name, checks=[phone(name, "skipped"), phone(other)])

    def test_the_newest_run_of_a_phone_counts(self):
        for old in ("failure", "cancelled"):
            self.ready(checks=[phone(IPHONE, "success", 5), phone(IPHONE, old, 4), phone(ANDROID)])
        for new in ("failure", "cancelled", None):
            for order in (1, -1):
                runs = [phone(IPHONE, new, 5), phone(IPHONE, "success", 4), phone(ANDROID)][::order]
                self.blocked("- phones: %s" % IPHONE, checks=runs)
        # The same commit can be on two PRs. The one that needs no phones only skips them.
        self.ready(checks=[phone(IPHONE, "skipped", 5), phone(IPHONE, "success", 4), phone(ANDROID)])
        self.blocked("ended with failure", checks=[phone(IPHONE, "skipped", 5), phone(IPHONE, "failure", 4), phone(ANDROID)])

    def test_reads_every_page_and_every_attempt_on_the_exact_head(self):
        asked = []

        class Pages(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if "/check-runs" in path:
                    asked.append(path)
                    first = [phone("other", cid=i) for i in range(98)] + PHONES
                    return {"total_count": 101,
                            "check_runs": first if path.endswith("page=1") else [phone(IPHONE, "failure", 500)]}
                return super().__call__(method, path, token, body)
        self.assertEqual(run(Pages(files=["app/x.ts"]), "gate", "--pr", "24")[0], 1)
        self.assertEqual(len(asked), 2)
        for path in asked:
            self.assertIn("/commits/%s/check-runs?filter=all" % HEAD, path)
        fake = Pages(files=["app/x.ts"])
        pr.api = fake
        self.assertEqual(pr.phone_problems("a/b", fake("GET", "/pulls/24", "t"), 24, "t", True), [IPHONE + " ended with failure"])

    def test_only_the_phone_workflow_counts(self):
        for own in ("failure", "cancelled", None):
            for name, other in ((IPHONE, ANDROID), (ANDROID, IPHONE)):
                self.blocked("- phones: " + name, checks=[phone(name, own, 4), phone(name, "success", 5, suite=8), phone(other)])
        # Another workflow's check of the same name says nothing bad either.
        self.ready(checks=PHONES + [phone(IPHONE, "failure", 5, suite=8)])

    def phones(self, runs, checks=PHONES, needed=True, home=1, base="main", events=(), others=()):
        fake = FakeGitHub(checks=checks, base=base)
        fake.phone_runs, fake.events, fake.other_prs = list(runs), list(events), list(others)
        pr.api = fake
        pull = fake("GET", "/pulls/24", "t")
        pull["head"]["repo"] = home and {"id": home}
        return pr.phone_problems("a/b", pull, 24, "t", needed)

    def test_only_a_run_started_for_this_pr_counts(self):
        for runs in ([phone_run()], [phone_run(8, "queued", number=20), phone_run()]):
            self.assertEqual(self.phones(runs), [])
        untitled = dict(phone_run(), display_title="Add a button")
        for bad in (phone_run(number=20), phone_run(number=240), phone_run(branch="elsewhere"), phone_run(home=2), untitled,
                    dict(phone_run(), display_title=None)):
            said = self.phones([bad])
            self.assertEqual(len(said), 2)
            for name, line in zip(pr.PHONE_CHECKS, said):
                self.assertIn(name + " did not run for this PR on the base it has now", line)
            self.assertEqual(self.phones([bad], needed=False), [])

    def test_a_run_for_another_base_does_not_count(self):
        """However late GitHub starts it."""
        self.assertEqual(len(self.phones([phone_run(base="section/x")])), 2)
        self.assertEqual(len(self.phones([phone_run(base="main-2")])), 2)
        self.assertEqual(self.phones([phone_run(base="section/x"), phone_run()]), [])
        self.assertEqual(self.phones([phone_run(base="section/x")], base="section/x"), [])

    def test_a_title_alone_does_not_make_a_run_count(self):
        """The title comes from the copy of the workflow that ran. On another base that copy can say anything."""
        for name in ("base_ref_changed", "automatic_base_change_succeeded"):
            def changed(at):
                return [{"event": "labeled"}, {"event": name, "created_at": "2026-12-27T%sZ" % at}]
            # The phones ran while the PR pointed at another base. The second run started just after the change.
            for run_, at in ((phone_run(), "10:30:00"), (phone_run(at="10:30:05"), "10:30:00")):
                said = self.phones([run_], events=changed(at))
                self.assertEqual(len(said), 2)
                self.assertIn("could be, for another PR or base", said[0])
            self.assertEqual(self.phones([phone_run(at="10:31:00")], events=changed("10:30:00")), [])
        self.assertEqual(len(self.phones([phone_run(at="09:59:59")])), 2)  # from before the PR opened
        # A second PR from the branch passes with this PR's title, after this PR's own phones failed.
        late = phone_run(8, at="10:10:00")
        checks = [phone(n, "failure") for n in pr.PHONE_CHECKS] + [phone(n, "success", 9, suite=8) for n in pr.PHONE_CHECKS]
        self.assertEqual(self.phones([phone_run(), late], checks, others=[other_pr("10:05:00", "10:09:58")]),
                         [n + " ended with failure" for n in pr.PHONE_CHECKS])

    def test_a_run_that_overlaps_another_pr_from_the_branch_does_not_count(self):
        for other, counts in ((other_pr("09:00:00"), False), (other_pr("09:00:00", "11:00:00", head=OLD), False),
                              (other_pr("09:00:00", "09:59:50"), False), (other_pr("09:00:00", "09:59:50", head=OLD), True),
                              (other_pr("09:00:00", "09:50:00"), True), (other_pr("10:05:00"), True)):
            self.assertEqual(self.phones([phone_run()], others=[other]) == [], counts, other)

    def test_a_time_that_can_not_be_read_is_refused(self):
        for kw in ({"runs": [dict(phone_run(), created_at=None)]}, {"runs": [phone_run()], "others": [other_pr("x")]},
                   {"runs": [phone_run()], "events": [{"event": "base_ref_changed"}]},
                   {"runs": [phone_run()], "events": [{"created_at": "2026-12-27T10:00:00Z"}]}):
            with self.assertRaises(pr.Refused):
                self.phones(**kw)

    def test_a_failed_run_for_another_pr_does_not_block(self):
        checks = PHONES + [phone(n, "failure", 9, suite=8) for n in pr.PHONE_CHECKS]
        self.assertEqual(self.phones([phone_run(), phone_run(8, number=20)], checks), [])

    def test_a_missing_id_never_matches_a_missing_id(self):
        for lost in ({"head_repository": None}, {"head_repository": {}}, {"head_repository": {"id": None}}):
            for home in (None, 1):
                self.assertEqual(len(self.phones([dict(phone_run(), **lost)], home=home)), 2, lost)
        for lost in (None, {}, {"id": None}):
            checks = [dict(c, check_suite=lost) for c in PHONES]
            self.assertEqual(len(self.phones([dict(phone_run(), check_suite_id=None)], checks)), 2, lost)

    def test_says_why_a_phone_has_no_answer(self):
        """Never started, skipped and still running need different things from the builder."""
        skipped = [phone(n, "skipped") for n in pr.PHONE_CHECKS]
        for runs, checks, text in (([], [], "did not run on this head"), ([phone_run()], skipped, "was skipped on this head"),
                                   ([phone_run(status="queued")], [], "is not finished")):
            said = self.phones(runs, checks)
            self.assertEqual([line.startswith("%s %s" % (n, text)) for n, line in zip(pr.PHONE_CHECKS, said)], [True, True], said)

    def test_a_phone_run_that_started_again_blocks_before_its_phones_are_listed(self):
        fake = FakeGitHub(checks=PHONES)
        fake.phone_runs.append(phone_run(9, "queued"))
        pr.api = fake
        self.assertEqual(pr.phone_problems("a/b", fake("GET", "/pulls/24", "t"), 24, "t", True), ["a phone run on this head is not finished"])

    def test_a_list_that_is_missing_or_cut_short_is_never_ready(self):
        whole = {"/files": [{"filename": "docs/x.txt"}], "/check-runs": {"total_count": 2, "check_runs": PHONES},
                 "/workflows/": {"total_count": 1, "workflow_runs": [phone_run()]},
                 "/pulls?state=all": [other_pr("10:00:00", number=24)], "/issues/24/events": []}
        bad = {"/files": (None, [], {}, [{}], [{"filename": ""}]),
               "/check-runs": (None, {}, {"check_runs": PHONES}, {"total_count": 2}, {"total_count": 3, "check_runs": PHONES}),
               "/workflows/": (None, {}, {"total_count": 1, "workflow_runs": []}, {"total_count": 0, "workflow_runs": None},
                               {"total_count": 1, "workflow_runs": [None]}),
               "/pulls?state=all": (None, {}, [], [other_pr("09:00:00", "09:10:00")]), "/issues/24/events": (None, {})}
        for branch in ("section/x", "work"):
            whole["/workflows/"]["workflow_runs"][0]["head_branch"] = branch
            for part, answers in bad.items():
                for answer in answers + (whole[part],):
                    class Odd(FakeGitHub):
                        def __call__(self, method, path, token, body=None):
                            return answer if part in path else super().__call__(method, path, token, body)
                    comments = [result_comment(i, role, HEAD, "dot", "gpt", "pass", notes=PLAN if role == "plan-check" else None)
                                for i, role in enumerate(pr.GATE_ROLES + ("plan-check",), 1)]
                    with self.subTest(part, answer=answer, branch=branch):
                        code, out, err = run(Odd(comments=comments, branch=branch, checks=PHONES, files=["docs/x.txt"]),
                                             "gate", "--pr", "24")
                        self.assertEqual(code, 0 if answer is whole[part] else 1, out + err)
                        if code:
                            self.assertIn("GitHub ", err)

    def test_an_answer_that_can_not_be_read_is_refused_in_plain_words(self):
        good = FakeGitHub(branch="section/x")("GET", "/pulls/24", "t")
        for part, answer in (("/pulls/24", dict(good, head=None)), ("/pulls/24", dict(good, base="main")), ("/pulls/24", []),
                             ("/check-runs", {"total_count": 1, "check_runs": [{"name": IPHONE, "check_suite": {"id": SUITE}}]}),
                             ("/check-runs", {"total_count": 1, "check_runs": [{"name": IPHONE, "check_suite": "x"}]})):
            class Odd(FakeGitHub):
                def __call__(self, method, path, token, body=None):
                    return answer if path.split("?")[0].endswith(part) else super().__call__(method, path, token, body)
            with self.subTest(part, answer=answer):
                code, out, err = run(Odd(branch="section/x"), "gate", "--pr", "24")
                self.assertEqual(code, 1, out)
                says = "GitHub's answer for PR #24 could not be read" if part == "/pulls/24" else "GitHub sent an answer the gate could not read"
                self.assertIn("Refused: " + says, err)

    def test_a_pr_that_changes_while_it_is_read_is_never_ready(self):
        for later in ({"head": OLD}, {"base": "section/y"}):
            class Moving(FakeGitHub):
                def __call__(self, method, path, token, body=None):
                    if "/check-runs" in path:
                        answer = super().__call__(method, path, token, body)
                        for key, value in later.items():
                            setattr(self, key, value)
                        return answer
                    return super().__call__(method, path, token, body)
            comments = [result_comment(i, role, HEAD, "dot", "gpt", "pass") for i, role in enumerate(pr.GATE_ROLES, 1)]
            code, out, err = run(Moving(comments=comments, files=["docs/x.txt"]), "gate", "--pr", "24")
            self.assertEqual(code, 1, out)
            self.assertIn("changed while the gate was reading it", err)

    def test_a_plan_check_with_the_builders_model_never_counts(self):
        for risky in (False, True):
            self.blocked("- plan-check: needs 1 pass, has 0", risky=risky, plan_kw={"seat": "claude-5", "model": "sonnet"})

    def test_says_when_the_workflows_changed(self):
        self.assertIn("workflows: this PR changes them", self.ready(files=[".github/workflows/x.yml"], risky=True))
        self.assertNotIn("workflows:", self.ready())

    def test_checks_or_files_that_can_not_be_read_are_never_ready(self):
        for part in ("/check-runs", "/files", "/workflows/"):
            class Down(FakeGitHub):
                def __call__(self, method, path, token, body=None):
                    if part in path:
                        raise pr.Refused("GitHub answered 502", status=502)
                    return super().__call__(method, path, token, body)
            comments = [result_comment(i, role, HEAD, "dot", "gpt", "pass", notes=PLAN if role == "plan-check" else None)
                        for i, role in enumerate(pr.GATE_ROLES + ("plan-check",), 1)]
            comments += [result_comment(20 + i, role, HEAD, "claude-3", "claude", "pass") for i, role in enumerate(pr.GATE_ROLES)]
            code, out, err = run(Down(comments=comments, branch="section/x", checks=PHONES), "gate", "--pr", "24")
            self.assertEqual(code, 1, out)
            self.assertIn("502", err)

    def test_a_missing_or_weak_plan_check_blocks(self):
        self.blocked("- plan-check: needs 1 pass, has 0", plan=None)
        self.blocked("- plan-check: needs 1 pass, has 0", plan=None, body=BODY + "\n" + PLAN)
        self.blocked("- plan-check: fail by dot", plan_kw={"verdict": "fail"})
        for fields in ({"sha": OLD}, {"assoc": "NONE"}, {"assoc": "CONTRIBUTOR"}, {"seat": "claude-2"}):
            self.blocked("- plan-check: needs 1 pass, has 0", plan_kw=fields)
        page = PLAN_LINK.split("#")[0]
        for notes in ("", "All good.", "Plan check: yes", "Plan check:\n" + PLAN_LINK, "Plan check: https://example.com/a",
                      "Plan check: " + page, "Plan check: " + page + "#issuecomment-", "Plan check: https://example.com/?a=" + PLAN_LINK,
                      PLAN + "x", PLAN.replace("pull/7", "pull/0"), PLAN[:-1] + "0", PLAN.replace("SkyyPlayz", "someone")):
            self.blocked("the pass by dot does not count, because it leaves out: Plan check", plan=notes)
        hidden = "Verdict: pass\nPlan check: <!-- %s -->" % PLAN_LINK  # posted without the script
        self.assertEqual(pr.left_out("plan-check", hidden), ["Plan check"])
        for notes in ("- **Plan check:** <%s>" % PLAN_LINK, "Plan check: [passed](%s)" % PLAN_LINK,
                      PLAN.replace("issuecomment", "pullrequestreview")):
            self.ready(plan=notes)

    def test_a_failed_single_check_blocks_where_none_is_needed(self):
        for role in pr.SINGLE_ROLES:
            for where in ({"branch": "work"}, {"branch": "section/x-part", "base": "section/x", "checks": [
                    {"name": "soft-checks", "status": "completed", "conclusion": "success"}]}):
                kw = dict({"files": ["docs/x.txt"]}, **where)
                self.ready(plan=None, **kw)
                self.blocked("- %s: fail by dot" % role, plan_kw={"role": role, "verdict": "fail"}, **kw)

    def test_a_pr_that_changes_the_phone_run_needs_a_seat_to_check_it(self):
        path = ".github/workflows/phone-journeys.yml"
        said = "Phone run: read the diff. Both phones still open the app, and a broken journey still fails."
        for files in ([path], [("docs/old.yml", path)]):  # changed, or moved away
            kw = {"files": files, "branch": "work", "risky": True}  # a change to the workflows always is
            self.blocked("- phone-check: needs 1 pass, has 0", plan=None, **kw)
            self.ready(plan=said, plan_kw={"role": "phone-check"}, **kw)
            for fields in ({"sha": OLD}, {"assoc": "NONE"}, {"seat": "claude-2"}, {"model": "sonnet"}):
                self.blocked("- phone-check: needs 1 pass, has 0", plan=said, plan_kw=dict(fields, role="phone-check"), **kw)
            for notes in ("", "Looks good.", "Phone run:", "Phone run: n/a", "Phone run: <what you checked>"):
                self.blocked("it leaves out: Phone run", plan=notes, plan_kw={"role": "phone-check"}, **kw)
        self.assertNotIn("phone-check", self.ready(files=[".maestro/a.yaml"]).split("Gate:")[0])
        # GitHub never lists more files than this, so the workflow could be one of the rest.
        most = ["docs/%d.txt" % i for i in range(pr.MOST_FILES)]
        with mock.patch.object(pr, "changed_files", return_value=most):
            self.blocked("- phone-check: needs 1 pass, has 0", plan=None, branch="work", risky=True)
        with mock.patch.object(pr, "changed_files", return_value=most[1:]):
            self.ready(plan=None, branch="work", risky=True)

    def test_posting_a_phone_check_on_a_pr_whose_reviews_are_all_in(self):
        """The reviews fill their places, so this check has its own. A PR is never stuck for want of one line."""
        risky = BODY.replace("Risky: no", "Risky: yes")
        done = [result_comment(10 * n + i, role, HEAD, seat, provider, "pass")
                for n, (seat, provider) in enumerate((("dot", "gpt"), ("claude-3", "claude"))) for i, role in enumerate(pr.GATE_ROLES, 1)]
        fake = FakeGitHub(comments=done, body=risky, files=[".github/workflows/phone-journeys.yml"], checks=PHONES)
        self.assertEqual(run(fake, "gate", "--pr", "24")[0], 1)
        self.assertEqual(run(fake, *L("phone-check", "dot", "gpt"))[0], 0)
        self.assertIn("already held by dot", run(fake, *L("phone-check", "claude-3", "claude"))[2])
        code, _, err = run(fake, *(R("phone-check", "dot", "gpt", "pass") + ["--notes", "Fine."]))
        self.assertEqual(code, 1)
        self.assertIn("must say what you checked", err)
        code, _, err = run(fake, *(R("phone-check", "dot", "gpt", "pass") + ["--notes", "Phone run: both still open the app."]))
        self.assertEqual(code, 0, err)
        code, out, _ = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 0, out)

    def test_a_single_check_that_does_not_count_never_takes_the_place_of_one_that_does(self):
        """Posting, places and the gate use one rule, so a pass the gate ignores can't leave a PR stuck on this head."""
        notes = {"plan-check": PLAN, "phone-check": "Phone run: both still open the app."}
        for role in pr.SINGLE_ROLES:
            for risky in (True, False):
                for minutes in (0, 60):  # the other seat's lease is still live, or long dead
                    with self.subTest(role, risky=risky, minutes=minutes):
                        body = BODY.replace("Risky: no", "Risky: yes") if risky else BODY
                        def github(*more):
                            reviews = [result_comment(10 * n + i, name, HEAD, seat, provider, "pass")
                                       for n, (seat, provider) in enumerate((("dot", "gpt"), ("claude-3", "claude")))
                                       for i, name in enumerate(pr.GATE_ROLES, 1)]
                            section = role == "plan-check"
                            return FakeGitHub(comments=reviews + list(more), body=body, checks=PHONES,
                                              branch="section/x" if section else "work",
                                              files=["docs/x.txt" if section else ".github/workflows/phone-journeys.yml"])
                        # The builder's model is refused up front, with nothing posted.
                        fake = github()
                        self.assertIn("different model", run(fake, *(L(role, "claude-4", "claude") + ["--model", "sonnet"]))[2])
                        self.assertEqual(fake.posted, [])
                        with_lease(fake, role, "claude-4", "claude")
                        for model in ("sonnet", "Sonnet 5.6"):
                            code, _, err = run(fake, *(R(role, "claude-4", "claude", "pass", model=model) + ["--notes", notes[role]]))
                            self.assertEqual(code, 1)
                            self.assertIn("different model", err)
                        self.assertEqual(fake.posted, [])
                        # One that is already there does not count, and does not hold the place.
                        fake = github(lease_comment(80, role, HEAD, "claude-4", "claude", minutes),
                                      result_comment(81, role, HEAD, "claude-4", "claude", "pass", model="sonnet", notes=notes[role]))
                        code, out, _ = run(fake, "gate", "--pr", "24")
                        self.assertEqual(code, 1)
                        self.assertIn("%s: needs 1 pass, has 0 (a pass used the builder's model" % role, out)
                        self.assertIn("Another seat must do this", run(fake, *L(role, "claude-4", "claude"))[2])
                        code, _, err = run(fake, *L(role, "dot", "gpt"))
                        self.assertEqual(code, 0, err)
                        code, _, err = run(fake, *(R(role, "dot", "gpt", "pass") + ["--notes", notes[role]]))
                        self.assertEqual(code, 0, err)
                        code, out, _ = run(fake, "gate", "--pr", "24")
                        self.assertEqual(code, 0, out)
                        # The place is full now, and a fail by the builder's model still blocks.
                        with_lease(fake, role, "brother", "human")
                        self.assertEqual(run(fake, *(R(role, "brother", "human", "pass") + ["--notes", notes[role]]))[0], 1)
                        fake = github(result_comment(81, role, HEAD, "claude-4", "claude", "fail", model="sonnet"))
                        self.assertIn("%s: fail by claude-4" % role, run(fake, "gate", "--pr", "24")[1])
                        with_lease(fake, role, "dot", "gpt")
                        code, _, err = run(fake, *(R(role, "dot", "gpt", "pass") + ["--notes", notes[role]]))
                        self.assertEqual(code, 1)
                        self.assertIn("already has 1", err)

    def test_posting_a_plan_check(self):
        def post(notes, *more, seat="dot", provider="gpt", verdict="pass", **kw):
            fake = with_lease(FakeGitHub(branch="section/x", **kw), "plan-check", seat, provider)
            code, _, err = run(fake, *(R("plan-check", seat, provider, verdict) + ["--notes", notes] + list(more)))
            return code, len(fake.posted), err
        self.assertEqual(post(PLAN)[:2], (0, 1))
        self.assertEqual(post("The plan changed.", verdict="fail")[:2], (0, 1))
        for more in ([], ["--final"], ["--dry-run"]):
            code, posted, err = post("Looks good.", *more)
            self.assertEqual((code, posted), (1, 0))
            self.assertIn("must link the plan's passed check", err)
        code, posted, err = post(PLAN, seat="claude-2", provider="claude")
        self.assertEqual((code, posted), (1, 0))
        self.assertIn("built PR #24", err)

    def test_one_seat_records_the_plan_on_a_risky_section(self):
        risky = BODY.replace("Risky: no", "Risky: yes")
        fake = with_lease(FakeGitHub(branch="section/x", body=risky), "plan-check", "grok", "grok")
        code, _, err = run(fake, *L("plan-check", "dot", "gpt"))
        self.assertEqual(code, 1)
        self.assertIn("already held by grok", err)

    def test_a_section_that_changes_only_markdown_needs_no_phones(self):
        skipped = [phone(n, "skipped") for n in pr.PHONE_CHECKS]
        for checks in ([], skipped):
            self.assertIn("phones: not needed", self.ready(files=["README.md", "app/notes.mdx"], checks=checks))
        self.blocked("was skipped", files=["README.md", "x.txt"], checks=skipped)
        self.blocked("plan-check: needs", files=["README.md"], checks=skipped, plan=None)


def workflow_step(name, start, job=""):
    """The script of one step in a workflow, as GitHub runs it. The step starts at the line given, in the job given."""
    with open(os.path.join(HERE, "../../.github/workflows", name), encoding="utf-8") as f:
        lines = f.read().split("\n  %s:\n" % job, 1)[-1].split(start, 1)[1].split("        run: |\n", 1)[1].splitlines(True)
    script = list(itertools.takewhile(lambda line: not line.strip() or line.startswith(" " * 10), lines))
    return textwrap.dedent("".join(script))


class ScratchRepo:
    """A real Git repo in a temporary folder, to run a workflow's own step on. Names may hold bytes that aren't text."""

    def __init__(self, test):
        folder = tempfile.TemporaryDirectory()
        test.addCleanup(folder.cleanup)
        self.path = folder.name
        self.out = os.path.join(self.path, ".git/out")
        self.env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", GITHUB_OUTPUT=self.out,
                        RUNNER_TEMP=os.path.join(self.path, ".git"), LC_ALL="C.UTF-8")
        # GitHub's machines read UTF-8. In plain C the faults these tests look for can't show, so they would pass for nothing.
        size = subprocess.run(["bash", "-c", "x=$'\\303\\251'; echo ${#x}"], env=self.env, capture_output=True, text=True).stdout.strip()
        test.assertEqual(size, "1", "This machine has no C.UTF-8 locale, so the odd names here prove nothing. Install it and run again.")
        self.git("init", "-q")

    def git(self, *args):
        return subprocess.run(("git", "-c", "user.name=t", "-c", "user.email=t@example.com") + args, cwd=self.path, env=self.env,
                              check=True, capture_output=True, text=True, errors="surrogateescape").stdout.strip()

    def write(self, name, text=None):
        os.makedirs(os.path.dirname(os.path.join(self.path, name)), exist_ok=True)
        with open(os.path.join(self.path, name), "w", encoding="utf-8", errors="surrogateescape") as f:
            f.write("changed " + name if text is None else text)

    def commit(self, start=None, change=lambda: None):
        """Makes the change on top of the start commit, and gives the new commit."""
        if start:
            self.git("checkout", "-q", "--detach", start)
        change()
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", "x")
        return self.git("rev-parse", "HEAD")

    def run(self, script, *flags, **env):
        return subprocess.run(("bash", "--noprofile", "--norc", "-e") + flags + ("-c", script), cwd=self.path, capture_output=True,
                              text=True, env=dict(self.env, **env))


class OtherPullRequests(unittest.TestCase):
    def gate(self, checks=(), base="main", **kw):
        comments = [result_comment(10 * n + i, role, HEAD, seat, provider, "pass")
                    for n, (seat, provider) in enumerate((("dot", "gpt"), ("claude-3", "claude")))
                    for i, role in enumerate(pr.GATE_ROLES, 1)]
        code, out, _ = run(FakeGitHub(comments=comments, checks=list(checks), base=base, **kw), "gate", "--pr", "24")
        return code, out

    def test_a_change_the_phones_do_not_cover_goes_as_before(self):
        skipped = [phone(n, "skipped") for n in pr.PHONE_CHECKS]
        for files in (["tools/x.py"], ["START-HERE.md"], ["app/README.md"], [".github/workflows/full-checks.yml"], []):
            for checks in ([], skipped):
                code, out = self.gate(checks, files=files)
                self.assertEqual(code, 0, out)
                self.assertNotIn("plan-check:", out)

    def test_a_change_that_reaches_the_app_needs_both_phones(self):
        for name in ("app/x.ts", "server/x.ts", "shared/x.ts", "package.json", "package-lock.json", "tsconfig.base.json", ".maestro/a.yaml",
                     "tests/journeys/README.md", ".github/workflows/phone-journeys.yml", ("tools/x.ts", "app/x.ts")):
            with self.subTest(name):
                code, out = self.gate([], files=[name])
                self.assertEqual(code, 1, out)
                self.assertIn("- phones: %s did not run" % IPHONE, out)
                self.assertNotIn("plan-check:", out)
                ready = self.gate(PHONES, files=[name])[1].splitlines()
                extra = ["- phone-check: needs 1 pass, has 0"] if name == pr.PHONE_WORKFLOW_FILE else []
                self.assertEqual([line for line in ready if line.startswith("- p")], extra)

    def test_a_phone_that_started_anyway_must_pass(self):
        for end in (None, "failure", "cancelled"):
            code, out = self.gate([phone(IPHONE, end)], files=["tools/x.py"])
            self.assertEqual(code, 1, out)
            self.assertIn("- phones: " + IPHONE, out)

    def test_a_list_of_files_that_github_cut_short_needs_the_phones(self):
        self.assertTrue(pr.phones_needed(["docs/%d.md" % i for i in range(3000)], False))
        self.assertFalse(pr.phones_needed(["docs/%d.md" % i for i in range(2999)], True))

    def test_a_pr_into_a_section_never_waits_for_a_phone_that_skipped(self):
        soft = {"name": "soft-checks", "status": "completed", "conclusion": "success"}
        code, out = self.gate([soft] + [phone(n, "skipped") for n in pr.PHONE_CHECKS], base="section/x",
                              files=["app/x.ts"], branch="section/x-part")
        self.assertEqual(code, 0, out)
        self.assertNotIn("phones:", out)
        self.assertNotIn("plan-check:", out)

    def test_the_gate_and_the_workflow_start_the_phones_for_the_same_files(self):
        """Runs the workflow's own script on real commits, and asks the gate about the same files."""
        script = workflow_step("phone-journeys.yml", "        id: detect\n")
        names = ["app/x.ts", "app/caf\u00e9.ts", "app/a b.ts", "app/README.md", "app/n.mdx", "app/n.markdown", "server/x.ts",
                 "shared/x.ts", "package.json", "package-lock.json", "app/package.json", "app/app.config.ts", "app/journey/x.md",
                 "tests/journeys/README.md", "tests/x.ts", ".maestro/a.yaml", ".github/workflows/phone-journeys.yml",
                 ".github/workflows/full-checks.yml", "README.md", "docs/x.txt", "docs/app/x.ts", "tools/package.json",
                 "tsconfig.base.json", "app/tsconfig.base.json.x", "tsconfig.base.json.x", "docs/tsconfig.base.json"]
        # Names that Git puts in quotes, or that hold a line break, a rule's own sign or a byte that isn't text.
        names += ['app/a"b.ts', "app/a\\b.ts", "app/a\tb.ts", "app/a\nb.ts", "app/$(x).ts", "app/*.ts", "app/ x ", "app/\udcff.ts",
                  'server/"', "shared/\\", '.maestro/a"b.yaml', 'tests/journeys/a\\b.md', 'app/a"b.md', "app/a\\b.mdx", "app/a\nb.md",
                  "app/a.md\n", "app/a.md\nb.ts", "docs/x\napp/y.ts", "docs/x.md\n", 'docs/a"b.txt', '"app/x.ts', "package.json\n",
                  "x\npackage.json", "app/package.json\n", "x\n.maestro/a.yaml", "-n", "docs/x\n::error::y"]
        # Names one step away from a rule, so a dot that stands for any sign, or a missing end, shows.
        names += ["app/xmd", "app/x.md.ts", "packagexjson", "package.json.x", "package-lockxjson", "package-lock.json.x", "package-lock.json\n",
                  "tsconfigxbase.json", "tsconfig.basexjson", "tsconfig.base.json\n", "xgithub/workflows/phone-journeys.yml",
                  ".github/workflows/phone-journeysxyml", ".github/workflows/phone-journeys.yml.x", ".github/workflows/phone-journeys.yml\n",
                  "xmaestro/a.yaml", "app/appxconfig.ts", "app/app.configxts", "app/app.config.ts.x", "app/app.config.ts\n",
                  "app/packagexjson", "app/package.json.x"]
        # Names that end in the first half of a letter. Outside the C locale, bash's read takes the sign after one of these with it.
        halves = ["\udcc2", "\udcdf", "r\udce9sum\udce9", "\udce2\udc82", "\udcf4", "\udcfd"]
        names += ["zz" + half for half in halves]
        repo = ScratchRepo(self)

        def decide(base_commit, branch, base):
            return repo.run(script, "-o", "pipefail", BASE=base_commit, BASE_REF=base, HEAD_REF=branch)

        start = repo.commit(change=lambda: repo.write("app/old.ts"))
        cases = [([name], lambda name=name: repo.write(name)) for name in names]
        cases += [([], lambda: None),
                  (["docs/new.ts", "app/old.ts", "docs/x"], lambda: repo.write("docs/x") or repo.git("mv", "app/old.ts", "docs/new.ts"))]
        # The file that decides can stand anywhere in the list.
        groups = [["README.md", "docs/x.txt"], ["README.md", "app/x.ts"], ["docs/a.txt", "docs/b.txt", "shared/x.ts"],
                  ["README.md", "tests/journeys/a.md"], ["docs/a.txt", "tests/journeys/a.md", "tools/x.py"]]
        groups += [["docs/" + half, "package.json"] for half in halves]
        cases += [(files, lambda files=files: [repo.write(name) for name in files]) for files in groups]
        for files, change in cases:
            repo.commit(start, change)
            for branch, base in (("section/x", "main"), ("work", "main"), ("section/x", "section/y")):
                with self.subTest(files, branch=branch, base=base):
                    done = decide(start, branch, base)
                    self.assertEqual(done.returncode, 0, done.stderr)
                    lines = done.stdout.strip().splitlines()
                    # One line a file, so a name can't start a line that GitHub would read as an order.
                    self.assertEqual((lines[0], [line[:2] for line in lines[1:-1]]), ("Changed files:", ["- "] * len(files)))
                    said = lines[-1]
                    needed = (pr.phones_needed(files, branch == "section/x") if base == "main"
                              else any(re.search(pr.PHONE_RUN_FILE, f) for f in files))
                    self.assertEqual(said, "phones=%s" % str(needed).lower())
        # A list that can't be read is never "no phones needed", and an older list is never used instead.
        os.remove(repo.out)
        done = decide("0" * 40, "work", "main")
        self.assertNotEqual(done.returncode, 0)
        self.assertNotIn("phones=", done.stdout)
        self.assertFalse(os.path.exists(repo.out))

    def test_nothing_else_in_the_workflow_decides_whether_a_phone_runs(self):
        with open(os.path.join(HERE, "../../.github/workflows/phone-journeys.yml"), encoding="utf-8") as f:
            workflow = f.read()
        top, jobs = workflow.split("\njobs:\n", 1)
        self.assertIn("\non:\n  pull_request:\n\nconcurrency:", top)
        self.assertIn("\ndefaults:\n  run:\n    shell: bash\n\n", top)  # a shell of its own could swallow a failure
        self.assertNotRegex(workflow, r"(?m)^ +(?:- )?(?:container|shell):(?! bash$)")
        blocks = re.split(r"(?m)^(?=  [\w-]+:\n)", jobs)[1:]
        self.assertEqual([re.search(r"(?m)^    name: (.+)$", b).group(1) for b in blocks], ["phone-journeys-needed"] + list(pr.PHONE_CHECKS))
        changes, phones = blocks[0], blocks[1:]
        self.assertNotRegex(changes, r"(?m)^ +(- )?if:")
        self.assertIn("      phones: ${{ steps.detect.outputs.phones }}\n", changes)
        for name, value in (("BASE", "base.sha"), ("BASE_REF", "base.ref"), ("HEAD_REF", "head.ref")):
            self.assertIn("          %s: ${{ github.event.pull_request.%s }}\n" % (name, value), changes)
        self.assertNotIn("continue-on-error", workflow)
        for block, kind in zip(phones, ("iphone", "android")):
            self.assertEqual(re.findall(r"(?m)^    (?:needs|if): .*$", block),
                             ["    needs: changes", "    if: needs.changes.outputs.phones == 'true'"])
            # The journeys always run, as a step of their own, and nothing swallows a failure.
            steps = re.split(r"(?m)^      (?=- )", block)[1:]
            taps = [step for step in steps if "journeys:phone" in step]
            self.assertEqual(taps, ["""- name: Run the journeys
        run: npm run journeys:phone --workspace tests -- %s "$PHONE" "$APP_FILE" "$RUNNER_TEMP/proof"
""" % kind])
            for step in steps:  # only what comes after the journeys may have a condition
                self.assertEqual("        if: " in step, steps.index(step) > steps.index(taps[0]), step)
            self.assertEqual(set(re.findall(r"(?m)^        if: (.*)$", block)), {"${{ !cancelled() }}"})

    def test_the_workflow_names_its_runs_the_way_the_gate_reads_them(self):
        with open(os.path.join(HERE, "../../.github/workflows/phone-journeys.yml"), encoding="utf-8") as f:
            names = re.findall(r'(?m)^run-name: "(.*)"$', f.read())
        pull = "${{ github.event.pull_request.%s }}"
        self.assertEqual(names, [pr.PHONE_RUN_TITLE.replace("%d", "%s") % (pull % "number", pull % "base.ref")])


class OddNamesInTheChecks(unittest.TestCase):
    """Runs the steps of soft-checks.yml and full-checks.yml that read file names, on real commits."""

    # Names that Git puts in quotes, or that hold a line break, an order for GitHub, a sign bash could use, or a byte that isn't text.
    ODD = ["plain", 'a"b', "a\\b", "a\tb", "a\nb", "a\n::error::b", "caf\u00e9", "a b", "$(x)*", "\udcff"]
    # Files beside the odd one. Their names end in half a letter. Outside the C locale, bash's read takes the sign after it too.
    FIRST, LAST = "a/1\udcc2", "zz/1\udcc2"
    PLACES = ((), (LAST,), (FIRST, LAST), (FIRST,))  # alone, first, in the middle and last

    def step(self, start, job=""):
        """The step's script. It must be the same in both files, so one run proves both."""
        soft, full = (workflow_step("%s-checks.yml" % kind, start, job.replace("KIND", kind)) for kind in ("soft", "full"))
        self.assertEqual(soft, full)
        return soft

    def errors(self, done):
        """The lines GitHub reads as an order. Each must be one of the step's own errors."""
        return [line for line in done.stdout.splitlines() if line.lstrip().startswith("::")]

    def shown(self, repo, name):
        """The name as bash prints it on one line."""
        quoted = subprocess.run(["bash", "-c", 'printf %q "$1"', "bash", name], env=dict(repo.env, LC_ALL="C"), capture_output=True, text=True)
        self.assertNotIn("\n", quoted.stdout)
        return quoted.stdout

    def test_a_lost_test_file_is_named_whatever_its_name_and_place(self):
        script = self.step("      - name: Test guard", "KIND-checks")
        repo = ScratchRepo(self)
        js = 'it("works", () => {});\n'
        py = "import unittest\n\n\nclass T(unittest.TestCase):\n    def test_x(self):\n        pass\n"
        kinds = (("m/%s.test.ts", None, js, "Test file deleted: {}. Never delete a test to make checks pass."),
                 ("m/%s.test.ts", "m/%s.ts", js, "Test file renamed out of test naming: {} -> {}"),
                 ("m/%s.test.ts", "m/%s\udcc2", js, "Test file renamed out of test naming: {} -> {}"),
                 ("tools/post-result/test_%s.py", "tools/x/test_%s.py", py, "Test file moved where the test runner does not find it: {} -> {}"))
        root = repo.commit()
        # Every name at once, then two names alone in each place.
        sets = [(self.ODD, (self.FIRST, self.LAST))] + [([odd], beside) for odd in ("plain", 'a"b') for beside in self.PLACES]
        for (old, new, text, error), (odds, beside) in itertools.product(kinds, sets):
            lost = [[name % odd for name in (old, new) if name] for odd in odds]

            def change():
                for names in lost:
                    if new:
                        os.makedirs(os.path.dirname(os.path.join(repo.path, names[1])), exist_ok=True)
                        os.rename(*(os.path.join(repo.path, name) for name in names))
                    else:
                        os.remove(os.path.join(repo.path, names[0]))
                for name in beside:
                    repo.write(name)
                # As many tests come back, so the count alone would miss it. Git must not take it for a renamed file.
                repo.write("n/new.test.ts", "// " + "not the same text as before " * 20 * len(lost) + "\n" + js * len(lost))

            with self.subTest(lost, beside=beside):
                start = repo.commit(root, lambda: [repo.write(names[0], "%s %s %d\n" % (text, "#" if text is py else "//", n)) for n, names in enumerate(lost)])
                repo.commit(start, change)
                done = repo.run(script, BASE=start)
                self.assertCountEqual(self.errors(done), ["::error::" + error.format(*(self.shown(repo, name) for name in names)) for names in lost],
                                      done.stderr)
                self.assertEqual(done.returncode, 1)

    def test_a_change_that_keeps_its_tests_passes_the_guard(self):
        script = self.step("      - name: Test guard", "KIND-checks")
        repo = ScratchRepo(self)
        js = 'it("works", () => {});\n'

        def first():
            repo.write("m/a.test.ts", js)
            for odd in self.ODD:
                repo.write("m/%s.txt" % odd, "note " + odd)

        start = repo.commit(change=first)

        def change():
            repo.git("mv", "m/a.test.ts", 'm/b"c.test.ts')
            for odd in self.ODD:
                repo.git("rm", "-q", "--", ":(literal)m/%s.txt" % odd)
                repo.write("n/%s.test.ts" % odd, js + odd.replace("\n", ""))

        for name, step in (("odd names", change), ("nothing", lambda: None)):
            with self.subTest(name):
                repo.commit(start, step)
                done = repo.run(script, BASE=start)
                self.assertEqual((self.errors(done), done.returncode), ([], 0), done.stdout + done.stderr)

    def test_a_new_skip_or_a_switched_off_check_is_still_found_beside_half_a_letter(self):
        script = self.step("      - name: Test guard", "KIND-checks")
        repo = ScratchRepo(self)
        js = 'it("works", () => {});\n'
        # Sample text for the scratch repo, not skipped tests here. The guard reads this file too, line by line, so the word is filled in.
        old, new = ("it.%s('%s');" % ("skip", name) for name in ("old", "new"))
        start = repo.commit(change=lambda: repo.write("a.test.ts", js + old + "\n"))
        repo.commit(start, lambda: repo.write("a.test.ts", js + "// \udcc2\n" + new + "\n// @ts-ignore\n"))
        done = repo.run(script, BASE=start)
        self.assertEqual(self.errors(done), ["::error::New skipped test added: +%s. Never skip a test to make checks pass." % new,
                                             "::error::New type or lint suppression without a reason on the same line: +// @ts-ignore"])
        self.assertEqual(done.returncode, 1)

    def test_a_change_is_only_documents_when_every_name_is_whatever_its_name_and_place(self):
        script = self.step("        id: detect\n")
        repo = ScratchRepo(self)
        start = repo.commit(change=lambda: repo.write("old.ts"))
        ends = ((".md", "false"), (".mdx", "false"), (".markdown", "false"), (".ts", "true"), (".md.ts", "true"), ("xmd", "true"), (".md\n", "true"))
        cases = [(["m/%s%s" % (odd, end)], heavy) for odd in self.ODD for end, heavy in (ends if odd == "plain" else (ends[0], ends[3], ends[-1]))]
        cases += [(sorted(["a/%s.md" % odd, "zz/%s.md" % odd, place + "/\udcc2"]), "true") for odd in ("plain", 'a"b') for place in ("0", "m", "zzz")]
        cases += [(["a/%s.md" % odd, "zz/%s.md" % odd], "false") for odd in self.ODD] + [([], "true")]
        for names, heavy in cases:
            with self.subTest(names):
                repo.commit(start, lambda: [repo.write(name) for name in names])
                done = repo.run(script, BASE=start, EVENT="pull_request")
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertEqual(done.stdout.splitlines(), ["Changed files:"] + ["- " + self.shown(repo, name) for name in names]
                                 + ["Run heavy checks: " + heavy])
                with open(repo.out, encoding="utf-8") as f:
                    self.assertEqual(f.read().splitlines()[-1], "heavy=" + heavy)
        repo.commit(start, lambda: repo.git("mv", "old.ts", "new.md"))  # code that became a document is still a code change
        self.assertIn("heavy checks: true", repo.run(script, BASE=start, EVENT="pull_request").stdout)
        repo.commit(start, lambda: repo.write("a.md"))
        for env in ({"EVENT": "merge_group", "BASE": start}, {"EVENT": "pull_request", "BASE": ""}, {"EVENT": "pull_request", "BASE": "0" * 40}):
            self.assertEqual(repo.run(script, **env).stdout, "Run heavy checks: true\n")

    def test_a_change_that_cannot_be_read_fails_the_step(self):
        repo = ScratchRepo(self)
        test = lambda: repo.write("a.test.ts", 'it("works", () => {});\n')
        other = repo.commit(change=test)
        repo.git("checkout", "-q", "--orphan", "apart")
        repo.commit(change=lambda: repo.write("b.md"))  # shares no history with the other, so Git can't compare them
        for start, job, base in (("        id: detect\n", "", other), ("      - name: Test guard", "KIND-checks", other),
                                 ("      - name: Test guard", "KIND-checks", "0" * 40)):
            with self.subTest(start, base=base):
                done = repo.run(self.step(start, job), BASE=base, EVENT="pull_request")
                self.assertNotEqual(done.returncode, 0)
                self.assertIn("fatal:", done.stderr)
                self.assertNotIn("tests: base", done.stdout)
                self.assertFalse(os.path.exists(repo.out))

    def test_a_file_that_holds_a_secret_is_found_whatever_its_name_and_place(self):
        script = self.step("      - name: Secret file guard", "KIND-checks")
        repo = ScratchRepo(self)
        root = repo.commit()
        names = ["m/%s%s" % (odd, end) for odd in self.ODD for end in (".pem", ".key", ".p12")] + [".env", "m/.env", 'm/.env.a"b', "m/.env.local"]
        # Every name at once, then two names alone in each place.
        for found, beside in [(names, (self.FIRST, self.LAST))] + [([name], beside) for name in ("m/.env", 'm/a"b.key') for beside in self.PLACES]:
            with self.subTest(found, beside=beside):
                repo.commit(root, lambda: [repo.write(name) for name in (*found, *beside)])
                done = repo.run(script)
                self.assertCountEqual(self.errors(done), ["::error::Forbidden secret file detected in repository: " + self.shown(repo, name)
                                                          for name in found])
                self.assertEqual(done.returncode, 1)
        repo.commit(root, lambda: [repo.write(n) for n in ("m/env", "m/a.pem.md", "m/xenv", "m/apem", self.FIRST)])
        done = repo.run(script)
        self.assertEqual((done.stdout, done.returncode), ("", 0), done.stderr)
        with open(os.path.join(repo.path, ".git/index"), "w", encoding="utf-8") as f:
            f.write("broken")
        self.assertNotEqual(repo.run(script).returncode, 0)


def claim(seat, provider, assoc="OWNER"):
    return [{"id": 1, "body": "Builder seat: %s\nBuilder provider: %s\nBuilder model: %s" % (seat, provider, BUILT_ON.get(provider, "gpt-6")),
             "author_association": assoc}]


def part_pr(number, body="", merged=True, ref="part", home=pr.DEFAULT_REPO):
    return {"number": number, "body": body, "merged_at": "2026-12-26T10:00:00Z" if merged else None,
            "head": {"ref": ref, "repo": {"full_name": home}}}


def built_by(seat, provider):
    return "Builder seat: %s\nBuilder provider: %s\nBuilder model: %s" % (seat, provider, BUILT_ON.get(provider, "gpt-6"))


class SeatNames(unittest.TestCase):
    """A seat name belongs to one company and has one spelling."""
    GOOD = (("claude", "duet claude duet-2 claude-3 duet-14 duet-100"), ("gpt", "dot gpt dot-2 dot-25"),
            ("grok", "grok nix ranger grok-2"), ("openrouter", "openrouter-moonshotai openrouter-minimax openrouter-z-ai"),
            ("human", "brother skyy vin-2 robot dottie grokking claudette"))
    BAD = (("claude", "dot gpt-2 grok human brother duet2 duet-1 duet-0 duet-02 duet- duet-2-3 duet-two duet--2 my-duet duett openrouter"),
           ("gpt", "duet dot-1 dot_2 dot.2 dot-02 gpt-6-astra checker-1 openrouter-gpt"), ("grok", "dot grok-1 nix-01 xai"),
           ("openrouter", "openrouter openrouter-anthropic openrouter-minimax-2 minimax dot"),
           ("human", "duet dot-2 dot-1 grok2 claude-code gpt-6 openrouter openrouter-minimax ranger"),
           ("google", "duet gemini"), ("", "duet"), (None, "duet"), ("Claude", "duet"))

    def test_a_seat_name_fits_one_company(self):
        for provider, seats in self.GOOD:
            for seat in seats.split():
                self.assertEqual(pr.seat_problem(seat, provider), "", (seat, provider))
                self.assertEqual([p for p in pr.PROVIDERS if not pr.seat_problem(seat, p)], [provider], seat)
        for provider, seats in self.BAD:
            for seat in seats.split() + ["", None, "Duet", "duet 2", "duet\n", "-duet", "a" * 32]:
                self.assertTrue(pr.seat_problem(seat, provider), (seat, provider))
        self.assertEqual(set(pr.AI_SEATS), set(pr.PROVIDERS) - {"human"})

    def test_every_seat_that_gets_asked_can_post(self):
        """seats.json says who is asked, AI_SEATS whose results count. A seat in only the first would work for nothing."""
        with open(os.path.join(HERE, "seats.json"), encoding="utf-8") as source:
            seats = json.load(source)["seats"]
        self.assertTrue(seats)
        for s in seats:
            # OpenRouter is one entry there. Each of its models posts under its maker's name.
            names = pr.AI_SEATS["openrouter"] if s["seat"] == "openrouter" else [s["seat"]]
            for name in names:
                self.assertEqual(pr.seat_problem(name, s["provider"]), "", name)

    def test_a_lease_or_result_needs_a_seat_of_its_company(self):
        for seat, provider in (("dot-2", "claude"), ("duet-1", "claude"), ("grok", "human"), ("checker", "gpt")):
            for args in (L("critic", seat, provider), R("critic", seat, provider, "pass"), R("critic", seat, provider, "fail")):
                with self.subTest(seat=seat, provider=provider, args=args[0]):
                    fake = FakeGitHub()
                    code, _, err = run(fake, *args)
                    self.assertEqual((code, fake.posted), (1, []))
                    self.assertIn("--seat and --provider don't fit: %s" % pr.seat_problem(seat, provider), err)

    def test_a_pass_under_a_wrong_name_does_not_count_and_a_fail_still_blocks(self):
        def gate(*who):
            fake = FakeGitHub(comments=[result_comment(10 * n + i, role, HEAD, seat, provider, verdict)
                                        for n, (seat, provider, verdict) in enumerate(who) for i, role in enumerate(pr.GATE_ROLES, 1)])
            return fake, run(fake, "gate", "--pr", "24")
        for seat, provider in (("duet-3", "gpt"), ("dot-1", "gpt"), ("dot", "human")):
            with self.subTest(seat=seat, provider=provider):
                fake, (code, out, _) = gate((seat, provider, "pass"))
                self.assertEqual(code, 1)
                self.assertIn("critic: needs 1 pass, has 0; the pass by %s does not count, because %s" % (seat, pr.seat_problem(seat, provider)), out)
                self.assertEqual(run(fake, *L("critic", "dot-2", "gpt"))[0], 0)  # it holds no place
                self.assertEqual(gate(("dot-2", "gpt", "pass"), (seat, provider, "fail"))[1][0], 1)
        self.assertEqual(gate(("dot-2", "gpt", "pass"))[1][0], 0)

    def test_a_lease_under_a_wrong_name_holds_no_place(self):
        for seat, provider, code in (("dot-1", "gpt", 0), ("duet-3", "gpt", 0), ("dot-3", "gpt", 1)):
            fake = FakeGitHub(comments=[lease_comment(5, "critic", HEAD, seat, provider)])
            self.assertEqual(run(fake, *L("critic", "grok", "grok"))[0], code, seat)

    # Each line is read to its end, and an empty one takes nothing from the line below it.
    HALF_READ = (("Seat: dot-3", "Seat: dot 3"), ("Seat: dot-3", "Seat: dot-3, duet"), ("Seat: dot-3", "Seat:\ndot-3"), ("Seat: dot-3", "Seat:"),
                 ("Provider: gpt", "Provider: gpt claude"), ("Provider: gpt", "Provider:\ngpt"), ("Provider: gpt", "Provider: gpt / claude"))

    def test_a_lease_counts_only_when_its_seat_and_provider_lines_are_read_whole(self):
        for old, new in (("", ""), ("Seat: dot-3", "Seat:  DOT-3 \r")) + self.HALF_READ:
            with self.subTest(new):
                lease = lease_comment(5, "critic", HEAD, "dot-3", "gpt")
                self.assertIn(old, lease["body"])
                lease["body"] = lease["body"].replace(old, new, 1) if old else lease["body"]
                good = (old, new) not in self.HALF_READ
                self.assertEqual([found["seat"] for found in pr.leases_for([lease], "critic", HEAD)], ["dot-3"] if good else [])
                self.assertEqual(run(FakeGitHub(comments=[lease]), *L("critic", "grok", "grok"))[0], 1 if good else 0)
                self.assertEqual(run(FakeGitHub(comments=[lease]), *R("critic", "dot", "gpt", "pass"))[0], 1)

    def test_a_result_counts_only_when_its_seat_and_provider_lines_are_read_whole(self):
        def gate(old, new, verdict="pass"):
            passes = [result_comment(i, role, HEAD, "dot-2", "gpt", "pass") for i, role in enumerate(pr.GATE_ROLES, 1)]
            second = [result_comment(10 + i, role, HEAD, "dot-3", "gpt", verdict) for i, role in enumerate(pr.GATE_ROLES, 1)]
            for c in second:
                self.assertIn(old, c["body"])
                c["body"] = c["body"].replace(old, new, 1)
            code, out, _ = run(FakeGitHub(comments=passes + second, body=BODY.replace("Risky: no", "Risky: yes")), "gate", "--pr", "24")
            return code, out
        self.assertEqual(gate("Seat: dot-3", "Seat: dot-3")[0], 0)
        for old, new in self.HALF_READ + (("Seat: dot-3", "Seat: dot-2"), ("Seat: dot-3", "Seat: dot-02")):
            with self.subTest(new):
                code, out = gate(old, new)
                self.assertEqual(code, 1)
                self.assertIn("critic: needs 2 pass, has 1", out)
                code, out = gate(old, new, "fail")
                self.assertEqual(code, 1)
                self.assertIn("fail", out)

    def test_builder_lines_need_a_seat_of_their_company(self):
        for seat, provider in (("dot", "claude"), ("duet-1", "claude"), ("builder", "gpt"), ("duet", "human")):
            fake = FakeGitHub(body=built_by(seat, provider) + "\nRisky: no")
            for args in (L("critic", "grok", "grok"), ("gate", "--pr", "24")):
                code, out, err = run(fake, *args)
                self.assertEqual((code, fake.posted), (1, []))
                self.assertIn("'Builder seat: %s' in " % seat, out + err)
                self.assertIn(" does not fit 'Builder provider: %s': %s" % (provider, pr.seat_problem(seat, provider)), out + err)
        self.assertEqual(run(FakeGitHub(body=built_by("Duet-2", "claude") + "\nRisky: no"), *L("critic", "grok", "grok"))[0], 0)

    def test_the_gate_shows_which_account_posted_each_result(self):
        cs = [dict(result_comment(i, role, HEAD, "dot", "gpt", "pass"), user={"login": "someone"}) for i, role in enumerate(pr.GATE_ROLES, 1)]
        code, out, _ = run(FakeGitHub(comments=cs), "gate", "--pr", "24")
        self.assertEqual(code, 0, out)
        for role in pr.GATE_ROLES:
            self.assertIn("%s: ok [dot/gpt/gpt-6.3-astra pass final by someone]" % role, out)
        self.assertIn("- Every pass is from a session of its own.", out)
        del cs[0]["user"]  # a closed account
        self.assertIn("critic: ok [dot/gpt/gpt-6.3-astra pass final]", run(FakeGitHub(comments=cs), "gate", "--pr", "24")[1])


class SameModel(unittest.TestCase):
    """A model doesn't check its own work, however its name is written, unless no other company can."""
    ALONE = "No other company: GPT and Grok are out of usage."

    def test_each_model_has_one_id(self):
        for name, model in (("claude-opus-5-6", "claude-opus-5-6"), ("Claude Opus 5.6", "claude-opus-5-6"), ("opus-5.6", "claude-opus-5-6"),
                            ("opus-5-6", "claude-opus-5-6"), (" Opus ", "claude-opus-5-6"), ("claude-opus-5-6[1m]", "claude-opus-5-6"),
                            ("Fable 5.2", "claude-fable-5-2"), ("sonnet", "claude-sonnet-5-6"), ("GPT-6.3 Astra", "gpt-6.3-astra"),
                            ("gpt-6-3-astra", "gpt-6.3-astra"), ("gpt-6.3", "gpt-6.3-astra"), ("GPT-6", "gpt-6"),
                            ("gpt-6.2-sol", "gpt-6.2-sol"), ("GPT-6.2 Sol", "gpt-6.2-sol"), ("Sol", "gpt-6.2-sol"), ("gpt 6.2", "gpt-6.2-sol"), ("grok-bot", "grok-4.7"), ("Grok", "grok-4.7"),
                            ("grok-4.7-high-fast", "grok-4.7"), ("human", "human"),
                            ("moonshotai/kimi-k3.1-pro", "moonshotai/kimi-k3.1-pro"), ("moonshotai/kimi-k3.1-pro:free", "moonshotai/kimi-k3.1-pro")):
            self.assertEqual(pr.known_model(name), model, name)
        for name in ("", None, "banana", "opus-9", "claude", "claude-opus-5-6 or so", "gpt-6, gpt-5", "gpt-6.2-astra", "gpt-6.3-sol", "sol, astra", "x opus", "openrouter/auto",
                     "anthropic/claude-opus-5-6", "moonshotai/", "moonshotai/kimi k3"):
            self.assertEqual(pr.known_model(name), "", name)
        # Only Claude's models may have Claude's name in front or its long context mark behind.
        for name in ("claude-gpt-6", "claude gpt 6.3 astra", "claude-sol", "sol[1m]", "claude-grok", "claude-grok-4.7", "claude-human", "gpt-6[1m]", "GPT-6.3 Astra [1m]",
                     "grok-4.7[1m]", "human[1m]", "moonshotai/kimi-k3.1-pro[1m]", "claude-claude-opus-5-6", "claude-opus-5-6[1m][1m]", "[1m]"):
            for providers in (pr.PROVIDERS,) + tuple((provider,) for provider in pr.PROVIDERS):
                self.assertEqual(pr.known_model(name, providers), "", (name, providers))
        self.assertEqual(pr.known_model("opus", ("gpt", "grok")), "")
        self.assertEqual(pr.known_model("moonshotai/kimi-k3.1-pro", ("gpt",)), "")

    def test_no_name_stands_for_two_models(self):
        for provider, models in pr.KNOWN_MODELS.items():
            for model, others in models.items():
                for name in (model,) + others:
                    self.assertEqual(pr.known_model(name), model)
        for provider, models in pr.FINAL_MODELS.items():
            for model in models:
                self.assertEqual(pr.known_model(model, (provider,)), model)

    def test_another_way_to_write_the_builders_model_is_still_that_model(self):
        for built in ("claude-opus-5-6", "Claude Opus 5.6", "opus"):
            for named in ("claude-opus-5-6", "Opus 5.6", "opus-5-6", "opus"):
                for risky in ("no", "yes"):
                    with self.subTest(built=built, named=named, risky=risky):
                        body = "Builder seat: duet\nBuilder provider: claude\nBuilder model: %s\nRisky: %s" % (built, risky)
                        fake = FakeGitHub(body=body, branch="section/x")
                        told = "Model claude-opus-5-6 built PR #24"
                        self.assertIn(told, run(fake, *(L("plan-check", "duet-2", "claude") + ["--model", named]))[2])
                        with_lease(fake, "plan-check", "duet-2", "claude")
                        post = R("plan-check", "duet-2", "claude", "pass", model=named) + ["--notes", PLAN + "\n" + self.ALONE]
                        self.assertIn(told, run(fake, *post)[2])
                        self.assertEqual(fake.posted, [])
                        fake = FakeGitHub(body=body, branch="section/x", comments=[result_comment(
                            1, "plan-check", HEAD, "duet-2", "claude", "pass", model=named, notes=PLAN + "\n" + self.ALONE)])
                        self.assertIn("plan-check: needs 1 pass, has 0 (a pass used the builder's model", run(fake, "gate", "--pr", "24")[1])

    def built(self, risky, *others, **kw):
        """A PR that GPT built on its top model, maybe with parts by others."""
        text = "Builder seat: dot\nBuilder provider: gpt\nBuilder model: GPT-6.3 Astra"
        return FakeGitHub(body="\n".join((text,) + others + ("Risky: " + risky,)), **kw)

    def test_a_company_checks_its_own_model_only_when_it_says_why_no_other_could(self):
        for risky in ("no", "yes"):
            for role in pr.GATE_ROLES:
                rest = PROBE_NOTES if role == "probe" else "Read it all."
                for line, good in ((self.ALONE, True), ("- **No other company:** Grok is at 95%.", True), ("", False),
                                   ("No other company:", False), ("No other company: n/a", False),
                                   ("No other company: <why none could>", False)):
                    with self.subTest(role, risky=risky, line=line):
                        notes = rest + "\n" + line
                        fake = self.built(risky)
                        code, _, err = run(fake, *(L(role, "dot-2", "gpt") + ["--model", "gpt-6.3-astra"]))
                        self.assertEqual(code, 0, err)
                        code, _, err = run(fake, *(R(role, "dot-2", "gpt", "pass") + ["--notes", notes]))
                        self.assertEqual((code, len(fake.posted)), (0, 2) if good else (1, 1), err)
                        if not good:
                            self.assertIn("another company must do this %s" % role, err)
                        # The gate reads one that was posted by hand the same way.
                        fake = self.built(risky, comments=[result_comment(1, role, HEAD, "dot-2", "gpt", "pass", notes=notes)])
                        out = run(fake, "gate", "--pr", "24")[1]
                        self.assertEqual("%s: %s" % (role, "ok" if risky == "no" else "needs 2 pass, has 1") in out, good, out)
                        self.assertEqual("a pass used the builder's model" in out, not good, out)

    def test_the_reason_never_replaces_the_other_company_on_a_risky_pr(self):
        def passes(*who):
            return [result_comment(10 * n + i, role, HEAD, seat, provider, "pass",
                                   notes=(PROBE_NOTES if role == "probe" else "") + "\n" + self.ALONE)
                    for n, (seat, provider) in enumerate(who) for i, role in enumerate(pr.GATE_ROLES, 1)]
        code, out, _ = run(self.built("yes", comments=passes(("dot-2", "gpt"), ("dot-3", "gpt"))), "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("must be from a different company", out)
        code, out, _ = run(self.built("yes", comments=passes(("dot-2", "gpt"), ("claude-3", "claude"))), "gate", "--pr", "24")
        self.assertEqual(code, 0, out)
        code, out, _ = run(self.built("yes", comments=passes(("dot", "gpt"), ("claude-3", "claude"))), "gate", "--pr", "24")
        self.assertEqual(code, 1)  # the builder's own seat never counts

    def test_a_checker_on_a_risky_pr_that_others_helped_build_needs_no_reason(self):
        claude = "Builder seat: duet\nBuilder provider: claude\nBuilder model: opus"
        passes = [result_comment(10 * n + i, role, HEAD, seat, provider, "pass")
                  for n, (seat, provider) in enumerate((("dot-2", "gpt"), ("claude-3", "claude"))) for i, role in enumerate(pr.GATE_ROLES, 1)]
        code, out, _ = run(self.built("yes", claude, comments=passes), "gate", "--pr", "24")
        self.assertEqual(code, 0, out)
        fake = self.built("yes", claude)
        self.assertEqual(run(fake, *(L("critic", "dot-2", "gpt") + ["--model", "gpt-6.3-astra"]))[0], 0)
        self.assertEqual(run(fake, *R("critic", "dot-2", "gpt", "pass"))[0], 0)
        # A normal PR has one checker, so nobody else would cover GPT's part.
        code, out, _ = run(self.built("no", claude, comments=passes[:3]), "gate", "--pr", "24")
        self.assertEqual(code, 1)
        self.assertIn("critic: needs 1 pass, has 0 (a pass used the builder's model", out)

    def test_only_a_company_shown_to_have_built_a_part_counts_as_another_builder(self):
        gpt = "Builder seat: dot\nBuilder provider: gpt\nBuilder model: gpt-6.3-astra"
        claude = built_by("duet", "claude")
        def fake(body="", claims=(), part=""):
            made = FakeGitHub(branch="section/x", body="Fixes #12\n%s\n%s\nRisky: yes" % (gpt, body), issues={12: {"labels": []}},
                              issue_comments={12: [{"id": n, "body": text, "author_association": who} for n, (text, who) in enumerate(claims, 1)]})
            made.parts["section/x"] = [part_pr(40, part)] if part else []
            return made
        for name, args, good in (("the PR's own text", dict(body=claude, claims=[(gpt, "OWNER")]), False),
                                 ("a claim by a stranger", dict(claims=[(gpt, "OWNER"), (claude, "NONE")]), False),
                                 ("a claim", dict(claims=[(gpt, "OWNER"), (claude, "OWNER")]), True),
                                 ("a merged part", dict(claims=[(gpt, "OWNER")], part=claude), True)):
            with self.subTest(name):
                made = with_lease(fake(**args), "critic", "dot-2", "gpt")
                code, _, err = run(made, *R("critic", "dot-2", "gpt", "pass"))
                self.assertEqual((code, len(made.posted)), (0, 1) if good else (1, 0), err)
                if not good:
                    self.assertIn("another company must do this critic", err)

    def test_the_single_checks_never_use_a_builders_model_even_when_several_companies_built(self):
        """Nobody else covers them, so a second builder changes nothing there."""
        both = "Builder seat: dot\nBuilder provider: gpt\nBuilder model: gpt-6.3-astra\n" + built_by("duet", "claude")
        for role, line in (("plan-check", PLAN), ("phone-check", "Phone run: both phones open the app and can fail.")):
            for seat, provider, model, good in (("dot-2", "gpt", "gpt-6.3-astra", False), ("duet-2", "claude", "claude-opus-5-6", False),
                                                ("duet-2", "claude", "claude-fable-5-2", True)):
                with self.subTest(role, model=model):
                    fake = FakeGitHub(branch="section/x", body=both + "\nRisky: yes", files=[".github/workflows/phone-journeys.yml"])
                    with_lease(fake, role, seat, provider)
                    code, _, err = run(fake, *(R(role, seat, provider, "pass", model=model) + ["--notes", line]))
                    self.assertEqual((code, len(fake.posted)), (0, 1) if good else (1, 0), err)
                    if not good:
                        self.assertIn("Model %s built PR #24" % model, err)
                    fake.comments = [result_comment(1, role, HEAD, seat, provider, "pass", model=model, notes=line)]
                    out = run(fake, "gate", "--pr", "24")[1]
                    self.assertIn("%s: %s" % (role, "ok" if good else "needs 1 pass, has 0 (a pass used the builder's model"), out)

    def test_a_pass_on_a_model_the_tool_does_not_know_counts_for_nothing(self):
        for model in ("banana", "claude-fable-5-2", "gpt-6 or so"):
            with self.subTest(model):
                fake = with_lease(FakeGitHub(branch="section/x"), "plan-check", "dot", "gpt")
                code, _, err = run(fake, *(R("plan-check", "dot", "gpt", "pass", model=model) + ["--notes", PLAN]))
                self.assertEqual((code, fake.posted), (1, []))
                self.assertIn("%s is not a model this tool knows for gpt" % model, err)
                fake = FakeGitHub(branch="section/x", comments=[
                    result_comment(1, "plan-check", HEAD, "dot", "gpt", "pass", model=model, notes=PLAN)])
                out = run(fake, "gate", "--pr", "24")[1]
                self.assertIn("plan-check: needs 1 pass, has 0; the pass by dot does not count, because it names no model this tool "
                              "knows for gpt: %s" % model, out)
                self.assertEqual(run(fake, *L("plan-check", "dot-2", "gpt"))[0], 0)  # and it holds no place

    def test_a_fail_counts_from_any_model(self):
        for model in ("sonnet", "banana"):  # sonnet built it
            for role in pr.CHECK_ROLES:
                fake = with_lease(FakeGitHub(), role, "claude-3", "claude")
                self.assertEqual(run(fake, *R(role, "claude-3", "claude", "fail", model=model))[0], 0)
                self.assertIn("%s: fail by claude-3" % role, run(fake, "gate", "--pr", "24")[1])


class WhoBuiltIt(unittest.TestCase):
    """Issue 265: a job this PR only talks about. Issue 267: the parts of a section."""

    def talks_about(self, text, state="closed", closed_at="2026-12-26T10:00:00Z"):
        """GPT's risky PR for #12. Its body also has the text, and #30 is a job that Claude's seat did in PR #20."""
        fake = FakeGitHub(body="Fixes #12\n%s\n%s\nRisky: yes" % (text, built_by("dot", "gpt")),
                          issues={12: {"labels": []}, 30: {"labels": [], "state": state, "closed_at": closed_at}},
                          issue_comments={12: claim("dot", "gpt"), 30: claim("duet", "claude")})
        fake.merged_prs = {20: self.merged_pr()}
        return fake

    def merged_pr(self, body="Fixes #30", into="main", at="2026-12-26T10:00:00Z", home=pr.DEFAULT_REPO):
        return {"number": 20, "body": body, "merged_at": at, "base": {"ref": into}, "home": home,
                "head": {"sha": OLD, "ref": "done"}, "state": "closed", "merged": at is not None, "labels": []}

    def refuses_duet(self, fake):
        code, out, err = run(fake, *L("critic", "duet", "claude"))
        return bool(code)

    def test_a_finished_job_that_the_pr_only_names_did_not_build_it(self):
        for text in ("See #30.", "Like in #30", "https://github.com/%s/issues/30" % pr.DEFAULT_REPO, "[the fix](#30)", "GH-30"):
            self.assertFalse(self.refuses_duet(self.talks_about(text)), text)

    def test_a_named_job_that_may_be_this_prs_still_counts(self):
        for text in ("Fixes #30", "closes: #30", "Resolved GH-30", "Part of #30", "**Part of** #30", "Part of issue #30",
                     "Part of [the section](https://github.com/%s/issues/30)" % pr.DEFAULT_REPO,
                     "Fixes %s#30" % pr.DEFAULT_REPO):
            self.assertTrue(self.refuses_duet(self.talks_about(text)), text)

    def test_a_finished_job_counts_unless_another_pr_brought_it_in(self):
        """Its dates prove nothing: work that was squashed into this PR has newer commits than the day its job closed."""
        def counts(*others, base="main"):
            fake = self.talks_about("See #30.")
            fake.base = base
            fake.merged_prs = {200 + n: dict(other, number=200 + n) for n, other in enumerate(others)}
            return self.refuses_duet(fake)
        right = self.merged_pr()
        self.assertFalse(counts(right))
        wrong = [self.merged_pr(at=None), self.merged_pr(into="work"), self.merged_pr(into="section/x"), self.merged_pr("See #30"),
                 self.merged_pr("Part of #30"), self.merged_pr("Fixes #31"), self.merged_pr(None), self.merged_pr(home="someone/else")]
        self.assertTrue(counts())
        for other in wrong:
            self.assertTrue(counts(other), other)
        self.assertFalse(counts(*wrong, right))
        self.assertFalse(counts(*[wrong[0]] * 100, right))
        # This PR goes into the same section branch as the PR that finished the job.
        self.assertFalse(counts(self.merged_pr(into="section/x"), base="section/x"))

    def test_a_finished_job_whose_note_names_its_merged_pr_without_the_word_pr(self):
        """What happened on PR #237: the job's work was in a section branch, and its note said '#228 and #232, both merged'."""
        def counts(note, other, assoc="OWNER"):
            fake = self.talks_about("See #30.")
            fake.merged_prs = {20: other}
            fake.issue_comments[30].append({"id": 9, "body": note, "author_association": assoc})
            return self.refuses_duet(fake)
        note, right = "Branch or PR: #19 and #20, both merged.", self.merged_pr(into="section/x")
        self.assertFalse(counts(note, right))
        self.assertTrue(counts(note, right, assoc="NONE"))
        for wrong in ("Branch or PR: #19, merged.", "Branch or PR: work, after #20.", "Next step: #20.", "Branch or PR: #20 and #24.",
                      "Branch or PR: #200.", "Branch or PR: other/repo#20.", "Branch or PR: #20.\nBranch or PR: #24."):
            self.assertTrue(counts(wrong, right), wrong)
        for wrong in (self.merged_pr(at=None, into="section/x"), self.merged_pr("See #30", into="section/x")):
            self.assertTrue(counts(note, wrong), wrong)

    def test_a_finished_jobs_history_that_cannot_be_read_is_refused(self):
        half = self.merged_pr()
        del half["merged_at"]
        def no_history(method, path, token, body=None):
            if "/issues/30/timeline" in path:
                raise pr.Refused("500")
            return fake(method, path, token, body)
        for other in (None, half, dict(self.merged_pr(), base=None), self.merged_pr(7)):
            fake = self.talks_about("See #30.")
            fake.merged_prs = {20: other} if other else {}
            code, _, err = run(fake if other else no_history, *L("critic", "grok", "grok"))
            self.assertEqual((code, fake.posted), (1, []), other)
            self.assertIn("Could not read which PR finished issue #30", err)

    def test_only_the_person_who_did_this_job_explains_a_missing_model(self):
        """W1: a section that only names a person's issue is still refused while nobody says which model built it."""
        person = {"labels": [{"name": "who:human"}]}
        nameless = [{"id": 1, "body": "Builder seat: duet\nBuilder provider: claude", "author_association": "OWNER"}]
        for body, issues, refused in (("Fixes #12\nRisky: no", {12: {"labels": []}}, 1),
                                      ("Fixes #12\nSee #50\nRisky: no", {12: {"labels": []}, 50: person}, 1),
                                      ("Fixes #12\nRisky: no", {12: person}, 0)):
            told = [{"id": 1, "body": "Claimed by me.", "author_association": "OWNER"}] if not refused else nameless
            fake = FakeGitHub(branch="section/x", body=body, issues=issues, issue_comments={12: told})
            code, _, err = run(fake, *L("critic", "duet-2", "claude"), "--model", "claude-fable-5-2")
            self.assertEqual(code, refused, err)
            self.assertEqual("has no 'Builder model:' line" in err, bool(refused))

    def test_a_job_that_was_opened_again_counts(self):
        self.assertTrue(self.refuses_duet(self.talks_about("See #30.", state="open")))

    def test_a_part_of_the_linked_job_counts_even_when_finished(self):
        fake = self.talks_about("See #30.")
        fake.issues[30]["parent_issue_url"] = "https://api.github.com/repos/%s/issues/12" % pr.DEFAULT_REPO
        self.assertTrue(self.refuses_duet(fake))

    def test_another_repos_issue_with_the_same_number_is_not_a_job(self):
        for text in ("See vercel/next.js#30", "Fixes vercel/next.js#30", "[#30](https://github.com/vercel/next.js/issues/30)",
                     "Part of [#30](https://github.com/vercel/next.js/issues/30)"):
            self.assertFalse(self.refuses_duet(self.talks_about(text, state="open", closed_at=None)), text)

    def test_a_later_job_that_mentions_a_finished_pr_did_not_build_it(self):
        """What happened with PR #237: a job claimed after it was merged mentions it, and built another PR."""
        def mentioned(note, issue=None):
            fake = FakeGitHub(body="Fixes #12\n%s\nRisky: yes" % built_by("dot", "gpt"),
                              issues={12: {"labels": []}, 30: {"labels": [], "state": "open", **(issue or {})}},
                              issue_comments={12: claim("dot", "gpt"), 30: claim("duet", "claude") + note})
            fake.links = pr.Refused("GitHub answered 403 on POST /graphql.", status=403)
            mention = {"event": "cross-referenced",
                       "source": {"issue": {"number": 30, "repository": {"full_name": pr.DEFAULT_REPO}}}}
            return lambda method, path, *rest: [mention] if "/issues/24/timeline" in path else fake(method, path, *rest)

        def note(line, who="OWNER"):
            return [{"id": 9, "body": "Handoff note\nBranch or PR: " + line, "author_association": who}]
        self.assertEqual(self.builders(mentioned(note("PR #77, branch later"))), (["dot"], ["gpt"]))
        self.assertEqual(run(mentioned(note("PR #77, branch later")), *L("critic", "duet", "claude"))[0], 0)
        # Its dates prove nothing, and neither does a note that is missing, unclear, not trusted, or about this PR too.
        for unclear in ([], note("branch later"), note("PR #77", "NONE"), note("PR #77 and PR #24")):
            fake = mentioned(unclear, {"created_at": "2099-01-01T00:00:00Z"})
            self.assertEqual(self.builders(fake)[0], ["dot", "duet"], unclear)
            self.assertEqual(run(fake, *L("critic", "duet", "claude"))[0], 1, unclear)
        # A part of this PR's own job counts, whatever its note says.
        part = mentioned(note("PR #77"), {"parent_issue_url": "https://api.github.com/repos/%s/issues/12" % pr.DEFAULT_REPO})
        self.assertEqual(self.builders(part)[0], ["dot", "duet"])

    def section(self, *parts, comments=(), claimed=("duet", "claude"), issues=None, claims=None):
        """Section PR #24 for #12, claimed by one seat, with these part PRs already in its branch."""
        fake = FakeGitHub(branch="section/x", comments=comments, body="Fixes #12\n%s\nRisky: yes" % built_by(*claimed),
                          issues={12: {"labels": []}, **(issues or {})},
                          issue_comments={12: claim(*claimed), **(claims or {})})
        fake.parts["section/x"] = list(parts)
        return fake

    def builders(self, fake):
        pr.api = fake
        seats, provs = pr.builder_info(pr.DEFAULT_REPO, 24, "t")[:2]
        return sorted(seats), sorted(provs)

    BOTH = (["dot", "duet"], ["claude", "gpt"])

    def test_a_section_counts_who_built_its_parts(self):
        self.assertEqual(self.builders(self.section()), (["duet"], ["claude"]))
        self.assertEqual(self.builders(self.section(part_pr(40, built_by("dot", "gpt")))), self.BOTH)
        # The claim on a job that the part PR names counts next to its own builder lines.
        for text in ("Fixes #30", "Part of #30"):
            fake = self.section(part_pr(40, text + "\n" + built_by("duet", "claude")), issues={30: {"labels": [], "state": "closed", "closed_at": "2026-12-26T10:00:00Z"}},
                                claims={30: claim("dot", "gpt")})
            self.assertEqual(self.builders(fake), self.BOTH, text)

    def test_a_finished_job_that_the_section_names_counts(self):
        """Its work can be in the branch without a part PR, and it closed long before the section's PR opened."""
        other_note = {"id": 9, "body": "[handoff]\nBranch or PR: PR #77", "author_association": "OWNER"}
        for note in ([], [other_note]):
            fake = self.section(issues={41: self.DONE}, claims={41: claim("dot", "gpt") + note},
                                comments=self.passes(("dot-2", "gpt"), ("dot-3", "gpt")))
            fake.body += "\nParts: #41"
            self.assertEqual(self.builders(fake), self.BOTH)
            self.assertEqual(self.not_covered(fake), [(r, "gpt") for r in pr.GATE_ROLES])
            self.assertEqual(run(fake, *L("phone-check", "dot", "gpt"))[0], 1)

    def test_the_finished_parts_of_a_job_that_the_section_names_count(self):
        """The section only names #41. Its finished part #42 has the finished part #43, and no part PR brought them in."""
        def named(state="closed"):
            fake = self.section(issues={n: self.DONE for n in (41, 42, 43)}, claims={43: claim("dot", "gpt")},
                                comments=self.passes(("dot-2", "gpt"), ("dot-3", "gpt")))
            fake.body += "\nParts: #41"
            fake.subs = {41: [self.sub(42)], 42: [self.sub(43, state=state), self.sub(41)]}
            return fake
        self.assertEqual(self.builders(named()), self.BOTH)
        self.assertEqual(self.not_covered(named()), [(r, "gpt") for r in pr.GATE_ROLES])
        for role in ("critic", "phone-check"):
            self.assertEqual(run(named(), *L(role, "dot", "gpt"))[0], 1, role)
        self.assertEqual(self.builders(named("open")), (["duet"], ["claude"]))
        # #44 is an open part of #41. It talks about this PR, but its note names the PR that did its work.
        for parent, expected in ((41, ["dot", "duet"]), (99, ["duet"])):
            fake = self.section(issues={41: self.DONE, 44: {"labels": [], "state": "open"}}, claims={
                44: claim("dot", "gpt") + [{"id": 9, "body": "Branch or PR: PR #20", "author_association": "OWNER"}]})
            fake.issues[44]["parent_issue_url"] = "https://api.github.com/repos/%s/issues/%d" % (pr.DEFAULT_REPO, parent)
            fake.body += "\nParts: #41"
            with mock.patch.object(pr, "linked_job_issues", lambda *_: ([12], [44])):
                self.assertEqual(self.builders(fake)[0], expected, parent)
        # Its claim is still no proof of the job this PR did.
        fake = named()
        fake.links, fake.body = [], "Parts: #41\nRisky: yes"
        self.assertIn("no linked job issue with a claim", run(fake, *L("critic", "grok", "grok"))[2])

    def test_a_pr_into_a_part_s_own_branch_counts(self):
        """What happened with PR #105: one seat's PR went into another seat's working branch, and that went into a section."""
        claude, gpt = built_by("duet", "claude"), built_by("dot", "gpt")
        fake = self.section(part_pr(40, claude, ref="work"))
        fake.parts["work"] = [part_pr(41, claude, ref="more")]
        fake.parts["more"] = [part_pr(42, gpt, ref="work")]
        self.assertEqual(self.builders(fake), self.BOTH)
        fake.parts["more"] = [part_pr(42, "No builder lines.")]
        self.assertIn("Cannot tell who built PR #42", run(fake, *L("critic", "grok", "grok"))[2])
        # Bringing main in brings no parts, and a branch in another repo is another branch.
        for part in ({"ref": "main"}, {"ref": "work", "home": "someone/questing"}, {"ref": "work", "merged": False}):
            fake = self.section(part_pr(40, claude, **part))
            fake.parts[part["ref"]] = [part_pr(41, gpt)]
            self.assertEqual(self.builders(fake), (["duet"], ["claude"]), part)

    def test_a_section_inside_the_section_names_its_jobs_the_same_way(self):
        """PR #40 brings section/y into section/x, and its text only names #41. No part PR brought #41 or its part #42 in."""
        def nested(text="Parts: #41", lines=built_by("duet", "claude"), **part):
            fake = self.section(part_pr(40, "%s\n%s" % (text, lines), **{"ref": "section/y", **part}),
                                issues={n: self.DONE for n in (41, 42, 43)})
            fake.subs = {41: [self.sub(42)], 42: [self.sub(43)]}
            return fake
        for num in (41, 42, 43):
            for deeper in (False, True):  # or section/z names it, one more section down
                fake = nested("Parts: none" if deeper else "Parts: #41")
                if deeper:
                    fake.parts["section/y"] = [part_pr(45, "Parts: #41\n" + built_by("duet", "claude"), ref="section/z")]
                fake.issue_comments[num] = claim("dot", "gpt")
                self.assertEqual(self.builders(fake), self.BOTH, (num, deeper))
        # An ordinary part, or a branch with that name in another repo, only mentions it.
        for part in ({"ref": "part"}, {"home": "someone/questing"}):
            fake = nested(**part)
            fake.issue_comments[41] = claim("dot", "gpt")
            self.assertEqual(self.builders(fake), (["duet"], ["claude"]), part)
        # A person's claim on it bars people. It still doesn't say who built the part that names it.
        fake = nested()
        fake.issue_comments[41] = claim("boss", "human")
        self.assertIn("built by a person", run(fake, *L("critic", "friend", "human"))[2])
        fake = nested(lines="")
        fake.issue_comments[41] = claim("dot", "gpt")
        self.assertIn("Cannot tell who built PR #40", run(fake, *L("critic", "grok", "grok"))[2])
        # An open part of #41 that talks about this PR counts, whatever its note says.
        fake = nested()
        fake.issues[44] = {"labels": [], "state": "open",
                           "parent_issue_url": "https://api.github.com/repos/%s/issues/41" % pr.DEFAULT_REPO}
        fake.issue_comments[44] = claim("dot", "gpt") + [{"id": 9, "body": "Branch or PR: PR #20", "author_association": "OWNER"}]
        with mock.patch.object(pr, "linked_job_issues", lambda repo, num, token: ([12], [44]) if num == 24 else ([], [])):
            self.assertEqual(self.builders(fake)[0], ["dot", "duet"])
        # The gate and the lease go by the same list.
        fake = nested()
        fake.issue_comments[42] = claim("dot", "gpt")
        fake.comments = self.passes(("dot-2", "gpt"), ("dot-3", "gpt"))
        self.assertEqual(self.not_covered(fake), [(r, "gpt") for r in pr.GATE_ROLES])
        fake.comments = self.passes(("dot", "gpt"), ("duet-26", "claude"))
        builders = pr.builder_info(pr.DEFAULT_REPO, 24, "test-token")
        for role in pr.GATE_ROLES:
            for seat, reason in (("dot", "seat"), ("dot-2", "")):
                result = {"verdict": "pass", "seat": seat, "provider": "gpt", "model": "gpt-6.3-astra"}
                self.assertEqual(pr.why_not_counted(role, result, builders, True), reason)
            fake.comments = []
            self.assertIn("Seat dot built PR", run(fake, *L(role, "dot", "gpt"))[2])
        fake.issues[42] = {"labels": [{"name": "who:human"}], "state": "closed"}
        self.assertIn("built by a person", run(fake, *L("critic", "friend", "human"))[2])

    def test_a_finished_part_counts_whatever_state_the_job_above_it_is_in(self):
        """#42 is a part of the section's job, and #43 a part of #42. No part PR brought #43 in."""
        def tree(who, root, *above, claimed=43, leaf=("closed", "completed")):
            inner = [part_pr(40, "Parts: #41\n" + built_by("duet", "claude"), ref="section/y")] if root == "nested" else []
            fake = self.section(*inner, issues={n: self.DONE for n in (41, 42, 43)}, claims={claimed: claim(*who)})
            if root == "named":
                fake.body += "\nParts: #41"
            fake.subs = {12 if root == "own" else 41: [self.sub(42, above[0], reason=above[1])],
                         42: [self.sub(43, leaf[0], reason=leaf[1]), self.sub(42, "open"), self.sub(12, "open")]}
            return fake
        gpt, alone = ("dot", "gpt"), (["duet"], ["claude"])
        for root in ("own", "named", "nested"):
            for above in (("closed", "completed"), ("open", "reopened"), ("open", None)):
                fake = tree(gpt, root, *above)
                self.assertEqual(self.builders(fake), self.BOTH, (root, above))
                fake.comments = self.passes(("dot-2", "gpt"), ("dot-3", "gpt"))
                self.assertEqual(self.not_covered(fake), [(r, "gpt") for r in pr.GATE_ROLES])
                fake.comments = []
                for role in pr.GATE_ROLES:
                    self.assertIn("Seat dot built PR", run(fake, *L(role, "dot", "gpt"))[2])
                person = tree(("boss", "human"), root, *above)
                self.assertIn("built by a person", run(person, *L("critic", "friend", "human"))[2])
            # One that was opened again was finished once. One that never was is not in the section yet.
            self.assertEqual(self.builders(tree(gpt, root, "open", None, leaf=("open", "reopened"))), self.BOTH, root)
            self.assertEqual(self.builders(tree(gpt, root, "open", "reopened", claimed=42)), self.BOTH, root)
            self.assertEqual(self.builders(tree(gpt, root, "open", None, leaf=("open", None))), alone, root)
            self.assertEqual(self.builders(tree(gpt, root, "open", None, claimed=42)), alone, root)
            # Unless it talks about this PR. Then its seat counts at any level, whatever its note says.
            fake = tree(gpt, root, "open", None, leaf=("open", None))
            fake.issues[43] = {"labels": [], "state": "open",
                               "parent_issue_url": "https://api.github.com/repos/%s/issues/42" % pr.DEFAULT_REPO}
            fake.issue_comments[43].append({"id": 9, "body": "Branch or PR: PR #20", "author_association": "OWNER"})
            with mock.patch.object(pr, "linked_job_issues", lambda repo, num, token: ([12], [43]) if num == 24 else ([], [])):
                self.assertEqual(self.builders(fake)[0], ["dot", "duet"], root)

    # Every state a sub-issue can be in, and whether its work is in the section once it is in that state.
    STATES = {"done": ("closed", "completed", True), "dropped": ("closed", "not_planned", True), "old": ("closed", None, True),
              "again": ("open", "reopened", True), "never": ("open", None, False)}

    def family(self, way, home=pr.DEFAULT_REPO):
        """A section with one big family of jobs. The top job has a sub-issue in each state, and so has each of those, three
        levels down. Each is named after the states on the way to it: "again-never" was never finished and sits under one
        that was opened again. Its seat has the issue's number. Returns the section, and each name's issue and if it counts.
        """
        duet = built_by("duet", "claude")
        text, links, parts = {
            "the section's own job": ("", {}, {}),
            "a job the section names": ("Parts: #41", {}, {}),
            "a job a part PR finishes": ("", {}, {"section/x": [part_pr(40, "Fixes #41\n" + duet)]}),
            "a job a part PR is part of": ("", {}, {"section/x": [part_pr(40, "Part of #41\n" + duet)]}),
            "a job GitHub links to a part PR": ("", {40: [41]}, {"section/x": [part_pr(40, duet)]}),
            "a job a section inside it names": ("", {}, {"section/x": [part_pr(40, "Parts: #41\n" + duet, ref="section/y")]}),
            "a job named by a section inside a part": ("", {}, {
                "section/x": [part_pr(40, duet, ref="work/a")],
                "work/a": [part_pr(44, "Parts: #41\n" + duet, ref="section/y")]}),
        }[way]
        fake, seats = self.section(issues={41: self.DONE}), {}
        fake.body, fake.part_links = fake.body + "\n" + text, links
        fake.parts.update(parts)
        level = [(12 if way == "the section's own job" else 41, "")]
        for _ in range(3):
            below = []
            for parent, name in level:
                fake.subs[parent] = []
                for word, (state, reason, counts) in self.STATES.items():
                    number, path = 100 + len(seats), (name + "-" + word).strip("-")
                    seats[path] = number, counts
                    fake.issues[number] = {"labels": [], "state": state}
                    fake.issue_comments[number] = claim("dot-%d" % number, "gpt") if counts else claim("grok-%d" % number, "grok")
                    fake.subs[parent].append(self.sub(number, state, home, reason))
                    below.append((number, path))
            level = below
        return fake, seats

    WAYS = ("the section's own job", "a job the section names", "a job a part PR finishes", "a job a part PR is part of",
            "a job GitHub links to a part PR", "a job a section inside it names", "a job named by a section inside a part")

    def test_only_a_jobs_own_state_decides_if_its_builder_counts(self):
        for way in self.WAYS:
            fake, seats = self.family(way)
            self.assertEqual(len(seats), 5 + 25 + 125)
            built = {"dot-%d" % number for number, counts in seats.values() if counts}
            found, companies = self.builders(fake)
            self.assertEqual(set(found), built | {"duet"}, way)
            self.assertEqual(companies, ["claude", "gpt"], way)
            # The lease and the gate go by the same list.
            for role, path in zip(pr.GATE_ROLES, ("never-done", "again-never-old", "dropped-again")):
                seat = "dot-%d" % seats[path][0]
                self.assertIn("Seat %s built PR" % seat, run(fake, *L(role, seat, "gpt"))[2], way)
            fake.comments = self.passes(("dot-2", "gpt"), ("dot-3", "gpt"))
            self.assertEqual(self.not_covered(fake), [(role, "gpt") for role in pr.GATE_ROLES], way)
            # Jobs under an issue in another repo are the section PR's to name, as the README says.
            self.assertEqual(self.builders(self.family(way, home="someone/else")[0]), (["duet"], ["claude"]), way)

    def test_only_a_jobs_own_state_decides_if_a_person_built_it(self):
        for way in self.WAYS:
            for above in self.STATES:
                for own, (_, _, counts) in self.STATES.items():
                    fake, seats = self.family(way)
                    fake.issues[seats[above + "-" + own][0]]["labels"] = [{"name": "who:human"}]
                    said = run(fake, *L("critic", "friend", "human"))[2]
                    self.assertEqual("built by a person" in said, counts, (way, above, own))

    def test_a_mention_does_not_say_who_built_a_part(self):
        fake = self.section(part_pr(40, "Like #30, a small fix."), issues={30: self.DONE}, claims={30: claim("duet", "claude")})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual((code, fake.posted), (1, []))
        self.assertIn("Cannot tell who built PR #40", err)

    def test_more_than_a_hundred_parts_are_all_read(self):
        own = [part_pr(n, built_by("duet", "claude")) for n in range(100, 200)]
        self.assertEqual(self.builders(self.section(*own)), (["duet"], ["claude"]))
        self.assertEqual(self.builders(self.section(*own, part_pr(40, built_by("dot", "gpt")))), self.BOTH)
        fake = self.section(issues={30: self.DONE}, claims={30: claim("dot", "gpt")})
        fake.subs[12] = [self.sub(n, state="open") for n in range(100, 200)] + [self.sub(30)]
        self.assertEqual(self.builders(fake), self.BOTH)

    def test_a_parts_claim_is_no_proof_of_the_sections_own_job(self):
        fake = self.section(part_pr(40, "Fixes #30"), issues={30: self.DONE}, claims={12: [], 30: claim("dot", "gpt")})
        code, _, err = run(fake, *L("critic", "grok", "grok"))
        self.assertEqual((code, fake.posted), (1, []))
        self.assertIn("no linked job issue with a claim", err)

    def test_a_part_job_that_does_not_exist_is_passed_over(self):
        fake = self.section(part_pr(40, "Fixes #99\n" + built_by("dot", "gpt")))
        fake.subs[99] = pr.Refused("GitHub said 404", 404)
        self.assertEqual(self.builders(fake), self.BOTH)

    def test_a_part_that_was_never_merged_did_not_build_the_section(self):
        self.assertEqual(self.builders(self.section(part_pr(40, built_by("dot", "gpt"), merged=False))), (["duet"], ["claude"]))

    def test_a_section_merged_into_this_one_brings_its_builders(self):
        fake = self.section(part_pr(40, built_by("duet", "claude"), ref="section/y"))
        fake.parts["section/y"] = [part_pr(41, built_by("dot", "gpt")), part_pr(42, built_by("duet", "claude"), ref="section/x")]
        self.assertEqual(self.builders(fake), self.BOTH)
        # A fork can call its branch anything.
        fake.parts["section/x"][0]["head"]["repo"]["full_name"] = "someone/else"
        self.assertEqual(self.builders(fake), (["duet"], ["claude"]))

    def test_a_finished_part_issue_counts_and_an_open_one_does_not(self):
        for state, home, expected in (("closed", pr.DEFAULT_REPO, self.BOTH), ("open", pr.DEFAULT_REPO, (["duet"], ["claude"])),
                                      ("closed", "someone/else", (["duet"], ["claude"]))):
            fake = self.section(issues={30: {"labels": [], "state": state, "closed_at": "2026-12-26T10:00:00Z"}},
                                claims={30: claim("dot", "gpt")})
            fake.subs[12] = [self.sub(30, state, home)]
            self.assertEqual(self.builders(fake), expected, (state, home))

    def plain(self, *parts, branch="work", **more):
        """The same PR from a branch that isn't named like a section."""
        fake = self.section(**more)
        fake.branch, fake.parts = branch, {branch: list(parts)}
        return fake

    def test_a_plain_pr_counts_the_prs_that_were_merged_into_it(self):
        dot, duet = built_by("dot", "gpt"), built_by("duet", "claude")
        fake = self.plain(part_pr(40, duet, ref="more"), comments=self.passes(("dot-2", "gpt"), ("dot-3", "gpt")))
        fake.parts["more"] = [part_pr(41, dot)]
        self.assertEqual(self.builders(fake), self.BOTH)
        self.assertEqual(run(fake, *L("critic", "dot", "gpt"))[0], 1)
        self.assertEqual(self.not_covered(fake), [(r, "gpt") for r in pr.GATE_ROLES])
        # The jobs its text names are read like a section's, and a part without builder lines is refused.
        for text in ("Parts: #41", "See #41"):
            fake = self.plain(part_pr(40, duet), issues={41: self.DONE}, claims={41: claim("dot", "gpt")})
            fake.body += "\n" + text
            self.assertEqual(self.builders(fake), self.BOTH, text)
        self.assertIn("Cannot tell who built PR #40, which PR #24", run(self.plain(part_pr(40)), *L("critic", "grok", "grok"))[2])

    def test_a_plain_pr_with_parts_does_not_have_to_follow_the_section_rules(self):
        fake = self.plain(part_pr(40, built_by("duet", "claude")), comments=self.passes(("grok", "grok"), ("dot", "gpt")))
        code, out, err = run(fake, "gate", "--pr", "24")
        self.assertEqual(code, 0, out + err)

    def test_a_plain_pr_without_merged_parts_stays_as_it_was(self):
        other = dict(issues={41: self.DONE}, claims={41: claim("dot", "gpt") + [
            {"id": 9, "body": "[handoff]\nBranch or PR: PR #77", "author_association": "OWNER"}]})
        for parts in ((), (part_pr(40, built_by("dot", "gpt"), merged=False),)):
            fake = self.plain(*parts, **other)
            fake.body += "\nSee #41"
            self.assertEqual(self.builders(fake), (["duet"], ["claude"]))
        # A fork's own main has the name of ours. The PRs into ours are no part of it.
        self.assertEqual(self.builders(self.plain(part_pr(40, built_by("dot", "gpt")), branch="main")), (["duet"], ["claude"]))

    def test_only_a_pr_going_into_main_reads_its_parts(self):
        for branch in ("section/x", "work"):
            fake = self.plain(part_pr(40, built_by("dot", "gpt")), branch=branch)
            fake.base = "section/z"
            self.assertEqual(self.builders(fake), (["duet"], ["claude"]))

    def test_the_parts_of_a_plain_pr_that_cannot_be_read_are_refused(self):
        class Broken(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if "/pulls?state=closed&base=" in path:
                    raise pr.Refused("GitHub said 502", 502)
                return super().__call__(method, path, token, body)
        nameless = part_pr(40, built_by("dot", "gpt"))
        del nameless["merged_at"]
        broken = Broken(body="Fixes #12\nRisky: yes", issues={12: {"labels": []}}, issue_comments={12: claim("duet", "claude")})
        for fake in (broken, self.plain(nameless)):
            code, _, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual((code, fake.posted), (1, []))
            self.assertIn("Could not read who built the parts", err)

    def test_a_builders_company_must_be_on_the_list(self):
        good, bad = built_by("duet", "claude"), built_by("dot", "openai")
        in_a_part = self.section(part_pr(40, bad))
        on_its_job = self.section(part_pr(40, "Fixes #30\n" + good), issues={30: self.DONE}, claims={30: claim("dot", "openai")})
        in_the_text, on_the_job = self.plain(), self.plain(claimed=("duet", "claude"), claims={12: claim("duet", "openai")})
        in_the_text.body += "\n" + bad
        for fake, where in ((in_a_part, "the text of PR #40"), (on_its_job, "a claim on issue #30"),
                            (in_the_text, "the text of PR #24"), (on_the_job, "a claim on issue #12")):
            code, _, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual((code, fake.posted), (1, []))
            self.assertIn("'Builder provider: openai' in %s is not a company this tool knows. Change it to one of these: "
                          "claude, gpt, grok, human, openrouter." % where, err)
            fake.comments = self.passes(("grok", "grok"), ("dot-2", "gpt"))
            self.assertEqual(run(fake, "gate", "--pr", "24")[0], 1)
        for company in pr.PROVIDERS:
            self.assertIn(company, self.builders(self.section(part_pr(40, built_by(pr.AI_SEATS.get(company, ("boss",))[0], company))))[1])

    def test_a_builder_line_that_does_not_say_who_in_full_is_refused(self):
        """An empty line must not borrow the next one, and a second name on a line must not go unseen."""
        good = built_by("dot", "gpt")
        for line, bad, told in (("Builder provider: gpt", "Builder provider:", "'Builder provider:' in %s is not filled in"),
                                ("Builder seat: dot", "Builder seat:", "'Builder seat:' in %s is not filled in"),
                                ("Builder model: gpt-6", "Builder model: ", "'Builder model:' in %s is not filled in"),
                                ("Builder model: gpt-6", "Builder model: <model>", "'Builder model:' in %s is not filled in"),
                                ("Builder model: gpt-6", "Builder model: TBD", "'Builder model:' in %s is not filled in"),
                                ("Builder provider: gpt", "Builder provider: claude, gpt", "'Builder provider: claude, gpt' in %s"),
                                ("Builder provider: gpt", "Builder provider: claude/gpt", "'Builder provider: claude/gpt' in %s"),
                                ("Builder provider: gpt", "Builder provider: gpt4", "'Builder provider: gpt4' in %s"),
                                ("Builder seat: dot", "Builder seat: duet, dot", "'Builder seat: duet, dot' in %s is not one seat's"),
                                ("Builder provider: gpt\n", "", "A builder in %s has no 'Builder provider:' line"),
                                ("Builder model: gpt-6", "", "A builder in %s has no 'Builder model:' line"),
                                ("Builder seat: dot", "Builder seat: duet\nBuilder seat: dot", "A builder in %s has no 'Builder pro")):
            text = good.replace(line, bad)
            self.assertNotEqual(text, good)
            on_a_job = claim("dot", "gpt")
            on_a_job[0]["body"] = text
            own = self.plain()
            own.body += "\n" + text
            for fake, where in ((self.section(part_pr(40, text)), "the text of PR #40"), (own, "the text of PR #24"),
                                (self.section(issues={30: self.DONE}, claims={30: on_a_job}), "a claim on issue #30")):
                fake.body += "\nParts: #30" if "#30" in where else ""
                code, _, err = run(fake, *L("critic", "grok", "grok"))
                self.assertEqual((code, fake.posted), (1, []), (bad, where))
                self.assertIn(told % where, err)

    def test_builder_lines_can_be_written_in_the_usual_ways(self):
        for text in ("- Builder seat: dot\r\n- Builder provider: GPT \r\n- Builder model: GPT-6.3 Astra\r\n",
                     "**Builder seat:** dot\n**Builder provider:** gpt\n**Builder model:** `gpt-6`",
                     "\u00a0Builder seat: dot\n-\u00a0Builder provider:\u00a0gpt\nBuilder model\u00a0: gpt-6",  # pasted from a page
                     "Builder team: dot\n\nBuilder-provider: **gpt**\n\nBuilder model: gpt 6.3",
                     built_by("dot", "gpt") + "\n" + built_by("duet", "claude")):
            self.assertEqual(self.builders(self.section(part_pr(40, text))), self.BOTH, text)

    def test_a_builders_model_must_be_one_that_the_tool_knows(self):
        good = "Builder seat: dot\nBuilder provider: gpt\nBuilder model: %s"
        for model in ("GPT 7", "gpt-6, `gpt-6.3-astra`", "gpt-6 (fast)", "claude-opus-5-6", "opus", "moonshotai/kimi-k3.1-pro"):
            for own in (True, False):
                with self.subTest(model, own=own):
                    fake = self.plain(claims={12: claim("dot", "gpt")}, claimed=("dot", "gpt")) if own else self.section(
                        part_pr(40, good % model))
                    fake.body += "\n" + good % model if own else ""
                    for action in (L("critic", "grok", "grok"), ("gate", "--pr", "24")):
                        code, _, err = run(fake, *action)
                        self.assertEqual((code, fake.posted), (1, []))
                        self.assertIn("'Builder model: %s" % model.strip("`"), err)
                        self.assertIn("the text of PR #%d is not a model this tool knows for gpt" % (24 if own else 40), err)

    def said(self, text):
        """The same builder lines in a part PR, in the PR's own text and in a claim: (where they stand, the fake GitHub)."""
        own = self.plain(claims={12: claim("dot", "gpt")})
        own.body += "\n" + text
        claims = [{"id": 1, "body": text, "author_association": "OWNER"}]
        return (("the text of PR #40", self.section(part_pr(40, text))), ("the text of PR #24", own),
                ("a claim on issue #12", self.plain(claims={12: claims})))

    def test_each_builders_model_is_checked_against_its_own_provider(self):
        def lines(seat, provider, model):
            return ["Builder seat: " + seat, "Builder provider: " + provider, "Builder model: " + model]
        duet, dot = lines("duet", "claude", "claude-opus-5-6"), lines("dot", "gpt", "gpt-6")
        kimi = lines("openrouter-moonshotai", "openrouter", "moonshotai/kimi-k3.1-pro")
        for good in (duet + dot, dot + duet, duet[::-1] + dot, duet + ["", "Some words."] + dot[::-1], duet + dot + kimi):
            for where, fake in self.said("\n".join(good)):
                with self.subTest(where, good=good):
                    seats, provs = self.builders(fake)
                    self.assertLessEqual({"duet", "dot"}, set(seats))
                    self.assertLessEqual({"claude", "gpt"}, set(provs))
        # Every model here belongs to one of the text's providers, only not to its own.
        for bad, model, provider in (
                (lines("duet", "claude", "gpt-6") + lines("dot", "gpt", "claude-opus-5-6"), "gpt-6", "claude"),
                (duet + lines("dot", "gpt", "opus"), "opus", "gpt"),
                (dot + lines("duet", "claude", "gpt-6")[::-1], "gpt-6", "claude"),
                (kimi + lines("dot", "gpt", "moonshotai/kimi-k3.1-pro"), "moonshotai/kimi-k3.1-pro", "gpt"),
                (duet + dot + lines("openrouter-moonshotai", "openrouter", "gpt-6"), "gpt-6", "openrouter")):
            for where, fake in self.said("\n".join(bad)):
                for action in (L("critic", "grok", "grok"), ("gate", "--pr", "24")):
                    with self.subTest(where, bad=bad, action=action[0]):
                        code, _, err = run(fake, *action)
                        self.assertEqual((code, fake.posted), (1, []))
                        self.assertIn("'Builder model: %s' in %s is not a model this tool knows for %s." % (model, where, provider), err)

    def test_builder_lines_that_do_not_stand_together_are_refused(self):
        """Then nobody can tell whose provider and model is whose, also when every kind is there as often as the others."""
        duet, dot = built_by("duet", "claude").split("\n"), built_by("dot", "gpt").split("\n")
        for mixed in ([line for pair in zip(duet, dot) for line in pair], duet[:2] + dot + duet[2:], duet[:1] + dot[:1] + duet[1:] + dot[1:]):
            for where, fake in self.said("\n".join(mixed)):
                for action in (L("critic", "grok", "grok"), ("gate", "--pr", "24")):
                    with self.subTest(where, mixed=mixed, action=action[0]):
                        code, _, err = run(fake, *action)
                        self.assertEqual((code, fake.posted), (1, []))
                        self.assertIn("The builder lines in %s don't show which provider and model belong to which seat" % where, err)

    def test_a_claim_may_name_only_a_seat_that_is_known_in_full_elsewhere(self):
        short = [{"id": 1, "body": "Builder seat: duet", "author_association": "OWNER"}]
        self.assertEqual(self.builders(self.plain(claims={12: short})), (["duet"], ["claude"]))
        self.assertEqual(run(self.plain(claimed=("dot", "gpt"), claims={12: short}), *L("critic", "grok", "grok"))[0], 1)

    SOL = "Builder seat: dot\nBuilder provider: gpt\nBuilder model: GPT-6.2 Sol"

    def models(self, fake):
        pr.api = fake
        return set(pr.builder_info(pr.DEFAULT_REPO, 24, "t")[4])

    def by_sol(self, claimed, risky="no"):
        """A PR that Sol built on job #12, with this text as the claim there."""
        return FakeGitHub(branch="work", body="Fixes #12\n%s\nRisky: %s" % (self.SOL, risky), issues={12: {"labels": []}},
                          issue_comments={12: [{"id": 1, "body": claimed, "author_association": "OWNER"}]})

    def test_a_claim_that_names_only_the_seat_keeps_the_model_that_really_built_it(self):
        """The owner's setting names GPT's top model. It must never stand in for the model in the full builder lines."""
        for claimed in ("Builder seat: dot", self.SOL):
            for risky in ("no", "yes"):
                fake = self.by_sol(claimed, risky)
                self.assertEqual(self.models(fake), {"gpt-6.2-sol"}, claimed)
                self.assertEqual(run(fake, *L("critic", "grok", "grok"))[0], 0)
                self.assertEqual(run(fake, *L("critic", "dot", "gpt", proof="setting"))[0], 1)  # it built this
        # A part in a section keeps its own model too, and the claim that says more than one model keeps them all.
        section = self.section(part_pr(40, self.SOL), issues={30: self.DONE}, claims={30: claim("dot", "gpt")})
        self.assertIn("gpt-6.2-sol", self.models(section))
        both = self.SOL + "\n" + self.SOL.replace("GPT-6.2 Sol", "gpt-6.3-astra")
        self.assertEqual(self.models(self.by_sol(both)), {"gpt-6.2-sol", "gpt-6.3-astra"})

    def test_a_gpt_builder_without_a_model_line_is_refused_whatever_the_setting_says(self):
        self.assertEqual(pr.SETTING_PROOF["gpt"], "gpt-6.3-astra")
        for text in ("Builder seat: dot\nBuilder provider: gpt", "Builder seat: dot\nBuilder provider: gpt\nBuilder model:",
                     "Builder seat: dot\nBuilder provider: gpt\nBuilder model: <model>"):
            for where, fake in self.said(text):
                for action in (L("critic", "grok", "grok"), L("critic", "dot-2", "gpt", proof="setting"), ("gate", "--pr", "24")):
                    with self.subTest(where, text=text, action=action):
                        code, _, err = run(fake, *action)
                        self.assertEqual((code, fake.posted), (1, []))
                        self.assertRegex(err, "in %s has no 'Builder model:' line|'Builder model:' in %s is not filled in" % (where, where))

    def test_an_earlier_builder_never_hides_a_later_one_whose_model_is_unknown(self):
        """A GPT run takes over from Claude or from an earlier GPT run, and can't show its model. That stops every check."""
        unknown = "Builder seat: dot\nBuilder provider: gpt"
        for earlier in (built_by("duet", "claude"), built_by("dot", "gpt")):
            for where, in_body, in_claim in (("the PR body", "\n" + unknown, ""), ("a claim", "", unknown)):
                notes = [{"id": n, "body": text, "author_association": "OWNER"} for n, text in enumerate((earlier, in_claim), 1) if text]
                fake = FakeGitHub(branch="work", body="Fixes #12\n%s%s\nRisky: no" % (earlier, in_body),
                                  issues={12: {"labels": []}}, issue_comments={12: notes})
                for action in (L("critic", "grok", "grok"), L("critic", "dot-2", "gpt", proof="setting"), ("gate", "--pr", "24")):
                    with self.subTest(where, earlier=earlier, action=action):
                        code, _, err = run(fake, *action)
                        self.assertEqual((code, fake.posted), (1, []))
                        self.assertIn("has no 'Builder model:' line", err)

    def test_the_model_that_built_it_never_checks_it_and_the_top_model_may(self):
        for model, good in (("gpt-6.2-sol", False), ("sol", False), ("gpt-6.3-astra", True)):
            with self.subTest(model):
                fake = with_lease(self.by_sol(self.SOL), "compliance", "dot-2", "gpt")
                code, _, err = run(fake, *R("compliance", "dot-2", "gpt", "pass", model=model))
                self.assertEqual((code, len(fake.posted)), (0, 1) if good else (1, 0), err)
                if not good:
                    self.assertIn("Model gpt-6.2-sol built PR #24", err)

    def test_a_risky_pr_that_sol_built_still_needs_another_company(self):
        for others, code in (((("dot-2", "gpt"), ("dot-3", "gpt")), 1), ((("dot-2", "gpt"), ("claude-3", "claude")), 0)):
            fake = self.by_sol(self.SOL, "yes")
            fake.comments = self.passes(*others)
            got, out, err = run(fake, "gate", "--pr", "24")
            self.assertEqual(got, code, out + err)
            if code:
                self.assertIn("must be from a different company", out)

    def test_a_pr_names_each_of_its_builders_in_full_whatever_a_claim_says(self):
        """A claim on the part's job, or another PR, can name the same seat. That doesn't complete this PR's own text."""
        duet, dot = built_by("duet", "claude"), built_by("dot", "gpt")
        full = duet + "\n" + dot
        for left_out in ("Builder seat: dot", "Builder provider: gpt", "Builder provider: gpt\nBuilder model: gpt-6",
                         "Builder seat: dot\nBuilder provider: gpt"):
            short = duet + "\n" + dot.replace(left_out, "")
            told = "has no '%s:' line" % left_out.split(":")[0]
            for body in (short, "\n".join(reversed(short.split("\n")))):
                part = self.plain(part_pr(40, "Fixes #30\n" + body), part_pr(41, dot), issues={30: self.DONE},
                                  claims={30: claim("dot", "gpt")})
                own = self.plain(claims={12: claim("dot", "gpt")})
                own.body += "\n" + body
                for fake, where in ((part, "PR #40"), (own, "PR #24")):
                    code, _, err = run(fake, *L("critic", "grok", "grok"))
                    self.assertEqual((code, fake.posted), (1, []))
                    self.assertIn("A builder in the text of %s %s" % (where, told), err)
        # Nor when it says no more than the seat, which is enough in a claim.
        fake = self.plain(part_pr(40, "Fixes #30\nBuilder seat: dot"), issues={30: self.DONE}, claims={30: claim("dot", "gpt")})
        self.assertIn("A builder in the text of PR #40 has no", run(fake, *L("critic", "grok", "grok"))[2])
        fake = self.plain(part_pr(40, "Fixes #30\n" + full), issues={30: self.DONE}, claims={30: claim("dot", "gpt")})
        self.assertEqual(self.builders(fake), self.BOTH)

    def test_a_claim_that_names_a_company_or_model_without_a_seat_is_refused(self):
        for text in ("Builder provider: gpt", "Builder model: gpt-6", "Builder seat: duet\nBuilder model: gpt-6"):
            odd = [{"id": 1, "body": text, "author_association": "OWNER"}]
            fake = self.plain(claimed=("duet", "claude"), issues={30: self.DONE}, claims={30: odd})
            fake.body += "\nFixes #30"
            self.assertIn("A builder in a claim on issue #30 has no", run(fake, *L("critic", "grok", "grok"))[2], text)

    def test_a_branch_inside_the_branch_is_read_the_same_way_whatever_its_name(self):
        """#40 took the branch in, and its text names #30: a job with a finished part #31, done without a part PR."""
        duet = built_by("duet", "claude")
        for outer in ("section/x", "work"):
            for inner in ("section/y", "more"):
                for who in (30, 31):
                    fake = self.plain(part_pr(40, "See #30\n" + duet, ref=inner), branch=outer,
                                      issues={n: self.DONE for n in (30, 31)}, claims={who: claim("dot", "gpt")})
                    fake.subs = {30: [self.sub(31)]}
                    fake.parts[inner] = [part_pr(41, duet)]
                    self.assertEqual(self.builders(fake), self.BOTH, (outer, inner, who))
                    fake.parts[inner] = [part_pr(41, duet, merged=False)]
                    # Nothing came in through this one, so it is an ordinary part and #30 is only talk.
                    alone = (["duet"], ["claude"]) if inner == "more" else self.BOTH
                    self.assertEqual(self.builders(fake), alone, (outer, inner, who))
        # Someone else's branch of the same name brought nothing here.
        fake = self.plain(part_pr(40, "See #30\n" + duet, ref="more", home="someone/else"), issues={30: self.DONE},
                          claims={30: claim("dot", "gpt")})
        fake.parts["more"] = [part_pr(41, duet)]
        self.assertEqual(self.builders(fake), (["duet"], ["claude"]))

    def test_a_pass_from_a_company_not_on_the_list_checks_nobodys_work(self):
        self.assertEqual(pr.unchecked_companies([{"provider": "openai"}], ["claude", "gpt"]), ["claude", "gpt"])
        self.assertEqual(pr.unchecked_companies([{"provider": "openai"}, {"provider": "gpt"}], ["claude", "gpt"]), ["gpt"])

    def test_a_deleted_issue_is_passed_over(self):
        gone = pr.Refused("GitHub said 410", 410)

        class Deleted(FakeGitHub):
            def __call__(self, method, path, token, body=None):
                if re.search(r"/issues/19($|/)", path):
                    raise gone
                return super().__call__(method, path, token, body)
        for branch, text in (("work", "See #19"), ("work", "Fixes #19"), ("section/x", "Parts: #19")):
            fake = Deleted(branch=branch, body="Fixes #12\n%s\nRisky: yes" % text, issues={12: {"labels": []}},
                           issue_comments={12: claim("duet", "claude")})
            code, out, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual(code, 0, err)
            self.assertNotIn("Retry later", out + err)

    def test_a_part_that_says_nowhere_who_built_it_is_refused(self):
        lines = built_by("dot", "gpt").split("\n")
        # Another builder's claim can be on the job it names, so only its own three lines say it.
        for body, claims in [("", {})] + [("\n".join(l for l in lines if l != left_out), {}) for left_out in lines] + [
                # This seat is known in full from the section's own text, but the part still has to say it.
                ("Builder seat: duet\nBuilder provider: claude", {}), ("Builder seat: duet\nBuilder model: gpt-6", {})] + [
                (text, {30: claim("duet", "claude")}) for text in ("Fixes #30", "Part of #30")]:
            fake = self.section(part_pr(40, body), issues={30: self.DONE}, claims=claims)
            code, _, err = run(fake, *L("critic", "dot-2", "gpt"))
            self.assertEqual((code, fake.posted), (1, []), body)
            self.assertIn("PR #40", err)

    DONE = {"labels": [], "state": "closed", "closed_at": "2026-12-26T10:00:00Z"}

    def sub(self, number, state="closed", home=pr.DEFAULT_REPO, reason=None):
        return {"number": number, "state": state, "state_reason": reason, "repository_url": "https://api.github.com/repos/" + home}

    def test_a_job_that_only_github_links_to_a_part_counts(self):
        fake = self.section(part_pr(40, built_by("duet", "claude")), issues={30: self.DONE}, claims={30: claim("dot", "gpt")})
        fake.part_links[40] = [30]
        self.assertEqual(self.builders(fake), self.BOTH)
        # The seat that did that job can't check the section, and a fresh one of its company can.
        self.assertEqual(run(fake, *L("critic", "dot", "gpt"))[0], 1)
        self.assertEqual(run(fake, *L("critic", "dot-2", "gpt"))[0], 0)

    def test_a_parts_links_that_cannot_be_read_are_refused(self):
        fake = self.section(part_pr(40, built_by("dot", "gpt")))
        fake.part_links[40] = pr.Refused("GitHub said 502", 502)
        code, _, err = run(fake, *L("critic", "dot-2", "gpt"))
        self.assertEqual((code, fake.posted), (1, []))
        self.assertIn("Could not read who built the parts", err)

    def test_the_finished_parts_of_a_parts_own_job_count(self):
        """A section inside the section: its job #30 has the finished part #31, which has its own finished part #32."""
        fake = self.section(part_pr(40, "Fixes #30\n" + built_by("duet", "claude"), ref="section/y"),
                            issues={n: self.DONE for n in (30, 31, 32)}, claims={32: claim("dot", "gpt")})
        fake.subs = {30: [self.sub(31)], 31: [self.sub(32), self.sub(30)]}
        self.assertEqual(self.builders(fake), self.BOTH)
        fake.subs[31] = [self.sub(32, state="open")]
        self.assertEqual(self.builders(fake), (["duet"], ["claude"]))

    def test_a_job_that_the_pr_is_part_of_brings_its_company_too(self):
        fake = self.section(issues={30: self.DONE}, claims={30: claim("dot", "gpt")},
                            comments=self.passes(("grok", "grok"), ("dot-2", "gpt")))
        fake.body += "\nPart of #30"
        self.assertEqual(self.builders(fake), self.BOTH)
        fake.comments = self.passes(("dot-2", "gpt"), ("dot-3", "gpt"))
        self.assertEqual(self.not_covered(fake), [(r, "gpt") for r in pr.GATE_ROLES])
        # It is still no proof of the job this PR did.
        fake.links, fake.body = [], "Part of #30\nRisky: yes"
        self.assertIn("no linked job issue with a claim", run(fake, *L("critic", "grok", "grok"))[2])

    def test_a_person_can_have_built_a_part(self):
        person = {"labels": [{"name": "who:human"}], "state": "closed", "closed_at": "2026-12-26T10:00:00Z"}
        duet = "\n" + built_by("duet", "claude")
        named = self.section(part_pr(40, "Fixes #30" + duet), issues={30: person}, claims={30: []})
        finished = self.section(issues={30: person}, claims={30: []})
        finished.subs[12] = [self.sub(30)]
        for fake in (named, finished):
            self.assertEqual(self.builders(fake), (["duet"], ["claude", "human"]))
        # A part that says so in its own lines, or in the claim on its job, with a name.
        body = self.section(part_pr(40, built_by("boss", "human")))
        claimed = self.section(part_pr(40, "Fixes #30" + duet), issues={30: self.DONE}, claims={30: claim("boss", "human")})
        # No part PR brought #41 in: the section names it, or names the job that it is a part of. Or the section says it.
        direct, nested, own = (self.section(issues={41: self.DONE, 42: self.DONE}, claims={41: claim("boss", "human")}) for _ in range(3))
        direct.body += "\nParts: #41"
        nested.body += "\nParts: #42"
        nested.subs[42] = [self.sub(41)]
        own.body += "\n" + built_by("boss", "human")
        for fake in (named, finished, body, claimed, direct, nested, own):
            code, _, err = run(fake, *L("critic", "friend", "human"))
            self.assertEqual((code, fake.posted), (1, []))
            self.assertIn("built by a person", err)
            result = {"verdict": "pass", "seat": "friend", "provider": "human", "model": "human"}
            builders = pr.builder_info(pr.DEFAULT_REPO, 24, "test-token")
            self.assertEqual(pr.why_not_counted("critic", result, builders, True), "person")  # the gate asks this too
            self.assertEqual(run(fake, *L("critic", "grok", "grok"))[0], 0)

    def test_a_person_who_built_a_job_this_pr_is_part_of_checks_no_part_of_it(self):
        person = {"labels": [{"name": "who:human"}]}
        fake = FakeGitHub(body="Fixes #12\nPart of #30\nRisky: yes", issues={12: {"labels": []}, 30: person},
                          issue_comments={12: claim("duet", "claude")})
        code, _, err = run(fake, *L("critic", "friend", "human"))
        self.assertEqual((code, fake.posted), (1, []))
        self.assertIn("built by a person", err)

    def test_a_part_needs_more_than_its_own_word_that_a_nameless_person_built_it(self):
        for claims in ({}, {30: [{"id": 1, "body": "Builder provider: human", "author_association": "OWNER"}]}):
            fake = self.section(part_pr(40, "Fixes #30\nBuilder provider: human"), issues={30: {"labels": []}}, claims=claims)
            code, _, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual((code, fake.posted), (1, []))
            self.assertIn("the text of PR #40 has no 'Builder seat:' line", err)

    def test_a_part_record_with_a_piece_missing_is_refused(self):
        """A record that can't be read must not make the list of builders shorter."""
        def without(record, *keys):
            return {k: v for k, v in record.items() if k not in keys}
        part, sub = part_pr(40, built_by("dot", "gpt")), self.sub(30)
        inner = part_pr(40, built_by("dot", "gpt"), ref="section/y")
        for bad in (None, "40", without(part, "number"), without(part, "merged_at"), without(part, "head"), without(part, "body"),
                    dict(part, number="40"), dict(part, merged_at=True), dict(part, merged_at="soon"), dict(part, body=7),
                    dict(part, head={}), dict(part, head={"ref": None}), dict(part, head={"ref": ""}), dict(part, head={"ref": "work"}), dict(inner, head={"ref": "section/y"}),
                    *(dict(inner, head={"ref": "section/y", "repo": repo})
                      for repo in ({}, {"full_name": None}, {"full_name": ""}, {"full_name": "questing"}, {"full_name": "a/b/c"}))):
            fake = self.section(bad)
            code, _, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual((code, fake.posted), (1, []), bad)
            self.assertIn("Could not read who built the parts", err)
        for bad in (None, 30, without(sub, "number"), without(sub, "state"), without(sub, "repository_url"), without(sub, "state_reason"),
                    dict(sub, number=None), dict(sub, state="done"), dict(sub, repository_url="somewhere")):
            fake = self.section(issues={30: self.DONE}, claims={30: claim("dot", "gpt")})
            fake.subs[12] = [bad]
            code, _, err = run(fake, *L("critic", "grok", "grok"))
            self.assertEqual((code, fake.posted), (1, []), bad)
            self.assertIn("Could not read who built the parts", err)
        # GitHub gives no repository for a fork that was deleted, and no text for a PR without one.
        fake = self.section(dict(inner, head={"ref": "section/y", "repo": None}),
                            dict(part_pr(41, "", merged=False), body=None))
        self.assertEqual(self.builders(fake), self.BOTH)

    def test_a_pr_without_its_branches_is_refused(self):
        """It could be a section, so its builders are unknown."""
        def broken(end, value):
            fake = self.section(part_pr(40, built_by("dot", "gpt")))
            def answer(method, path, token, body=None):
                found = fake(method, path, token, body)
                return dict(found, **{end: value}) if path.endswith("/pulls/24") else found
            return fake, answer
        for end in ("base", "head"):
            for value in (None, "main", {}, {"ref": None}, {"ref": ""}, {"ref": " "}, {"ref": 7}):
                if end == "head" and isinstance(value, dict):
                    value = dict(value, sha=HEAD)
                fake, pr.api = broken(end, value)
                with self.assertRaises(pr.Refused, msg=(end, value)) as err:
                    pr.builder_info(pr.DEFAULT_REPO, 24, "t")
                self.assertRegex(str(err.exception), "without a branch name|PR #24 could not be read")
                self.assertEqual(fake.posted, [])

    def test_unreadable_parts_are_refused(self):
        for broken in ("/pulls?state=closed", "/sub_issues"):
            for answer in ("error", "not a list"):
                fake = self.section(part_pr(40, built_by("dot", "gpt")))

                def api(method, path, token, body=None, fake=fake):
                    if broken in path:
                        if answer == "error":
                            raise pr.Refused("GitHub said 502", 502)
                        return {}
                    return fake(method, path, token, body)

                code, _, err = run(api, *L("critic", "dot-2", "gpt"))
                self.assertEqual((code, fake.posted), (1, []), broken)
                self.assertIn("Could not read who built the parts", err)

    def not_covered(self, fake):
        """What the gate says no reviewer from another company has checked, by role."""
        code, out, _ = run(fake, "gate", "--pr", "24")
        return re.findall(r"risky \((\w+)\).*Not covered yet: what (.*) built", out)

    def passes(self, *who):
        return [result_comment(10 * n + i, role, HEAD, seat, provider, "pass")
                for n, (seat, provider) in enumerate(who, 1) for i, role in enumerate(pr.GATE_ROLES)]

    def test_two_companies_built_it_so_fresh_seats_of_both_can_check_it(self):
        part = part_pr(40, built_by("dot", "gpt"))
        for who, left in (((("duet-26", "claude"), ("dot-2", "gpt")), None),
                          ((("duet-26", "claude"), ("duet-27", "claude")), "claude"),
                          ((("dot-2", "gpt"), ("dot-3", "gpt")), "gpt"),
                          ((("grok", "grok"), ("duet-26", "claude")), None),
                          ((("boss", "human"), ("duet-26", "claude")), None)):
            fake = self.section(part, comments=self.passes(*who))
            self.assertEqual(self.not_covered(fake), [(r, left) for r in pr.GATE_ROLES] if left else [], who)
        for seat, provider in (("dot", "gpt"), ("duet", "claude")):
            self.assertEqual(run(self.section(part), *L("critic", seat, provider))[0], 1, seat)
        for seat, provider in (("dot-2", "gpt"), ("duet-26", "claude")):
            code, _, err = run(self.section(part), *L("critic", seat, provider))
            self.assertEqual(code, 0, err)

    def test_a_third_review_must_cover_what_is_left(self):
        part = part_pr(40, built_by("dot", "gpt"))
        two = self.passes(("duet-26", "claude"), ("duet-27", "claude"))
        code, _, err = run(self.section(part, comments=two), *L("critic", "duet-28", "claude"))
        self.assertEqual(code, 1)
        self.assertIn("another company than claude", err)
        code, _, err = run(self.section(part, comments=two), *L("critic", "dot-2", "gpt"))
        self.assertEqual(code, 0, err)
        both = self.passes(("duet-26", "claude"), ("dot-2", "gpt"))
        self.assertEqual(run(self.section(part, comments=both), *L("critic", "grok", "grok"))[0], 1)

    def test_one_company_built_every_part_so_it_still_needs_another(self):
        part = part_pr(40, built_by("duet-3", "claude"))
        own = self.passes(("duet-26", "claude"), ("duet-27", "claude"))
        self.assertEqual(self.not_covered(self.section(part, comments=own)), [(r, "claude") for r in pr.GATE_ROLES])
        mixed = self.passes(("duet-26", "claude"), ("dot", "gpt"))
        self.assertEqual(self.not_covered(self.section(part, comments=mixed)), [])


class SpareTokenForChecks(unittest.TestCase):
    """GitHub may refuse check results to a fine-grained token. Only that read may use the spare token."""

    CHECKS = "/repos/o/r/commits/abc/check-runs?per_page=100"

    def setUp(self):
        env = mock.patch.dict(os.environ, {"CHECKS_READ_TOKEN": "spare", "GITHUB_REPOSITORY": "O/r"})
        env.start()
        self.addCleanup(env.stop)
        self.used = []

    def call(self, method="GET", path=CHECKS, token="main", codes=(403,)):
        codes = list(codes)

        def answer(req, timeout):
            self.used.append(req.get_header("Authorization"))
            if codes:
                raise urllib.error.HTTPError(req.full_url, codes.pop(0), "no", {}, None)
            return web_answer(b'{"check_runs": []}')
        with mock.patch("urllib.request.urlopen", side_effect=answer):
            return REAL_API(method, path, token)

    def test_a_refused_check_read_uses_the_spare_token(self):
        self.assertEqual(self.call(), {"check_runs": []})
        self.assertEqual(self.used, ["Bearer main", "Bearer spare"])

    def test_the_query_does_not_matter(self):
        for path in (self.CHECKS.split("?")[0], self.CHECKS + "&page=2", self.CHECKS.replace("per_page", "filter=all&per_page")):
            self.used.clear()
            self.call(path=path)
            self.assertEqual(self.used, ["Bearer main", "Bearer spare"], path)

    def test_a_check_read_that_works_never_uses_it(self):
        self.call(codes=())
        self.assertEqual(self.used, ["Bearer main"])

    def test_nothing_else_uses_it(self):
        # The later ones end like the check list or carry its path in the query, but are other resources.
        others = ["issues/1", "check-runs", "check-runs/5?x=1", "commits/abc/check-suites?per_page=100",
                  "contents/check-runs?ref=main", "contents/commits/abc/check-runs?ref=main",
                  "commits/abc/check-runs/5?per_page=100",
                  "contents/a?ref=/repos/o/r/commits/abc/check-runs?per_page=100"]
        cases = [{"path": "/repos/o/r/" + other} for other in others]
        cases += [{"path": self.CHECKS.replace("/o/r/", repo)} for repo in ("/o/other/", "/other/r/", "/x/o/r/")]
        cases += [{"method": "POST"}, {"codes": (404,)}, {"codes": (500,)}, {"token": "spare"}]
        for case in cases:
            self.used.clear()
            with self.assertRaises(pr.Refused):
                self.call(**case)
            self.assertEqual(len(self.used), 1, case)

    def test_without_a_spare_token_the_refusal_stands(self):
        os.environ["CHECKS_READ_TOKEN"] = " "
        with self.assertRaises(pr.Refused):
            self.call()
        self.assertEqual(self.used, ["Bearer main"])

    def test_without_a_repository_name_the_refusal_stands(self):
        del os.environ["GITHUB_REPOSITORY"]
        with self.assertRaises(pr.Refused):
            self.call()
        self.assertEqual(self.used, ["Bearer main"])

    def test_the_spare_token_can_be_refused_too(self):
        with self.assertRaises(pr.Refused):
            self.call(codes=(403, 403))
        self.assertEqual(len(self.used), 2)


if __name__ == "__main__":
    unittest.main(verbosity=1)

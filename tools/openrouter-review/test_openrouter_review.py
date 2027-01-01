"""Offline tests for openrouter_review.py. No network and no cost.
Run: python3 -m unittest discover -s tools/openrouter-review -p 'test_*.py'"""

import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), "post-result")]

import limits  # noqa: E402
import openrouter_review as tool  # noqa: E402
import sandbox  # noqa: E402
import test_post_result as github  # noqa: E402

KIMI, MINIMAX = tool.MODELS[0][0], tool.MODELS[1][0]
HEAD = github.HEAD
ROLES = ("critic", "shield", "probe")


def endpoint(model, price=0.5, **changes):
    return dict({"model_id": model, "supported_parameters": ["tools"],
                 "pricing": {"prompt": str(price / 1e6), "completion": str(price / 1e6)}}, **changes)


class FakeBox:
    def __init__(self, *_):
        self.repo = tempfile.mkdtemp()
        with open(os.path.join(self.repo, "app.py"), "w", encoding="utf-8") as fh:
            fh.write("one\ntwo\n")
        self.diffs = {"app.py": "+two\n"}
        self.stat, self.closed, self.exit = "app.py | 1 +\n", False, 0

    def install(self):
        return "ready"

    def run(self, command):
        return self.exit, "ran " + command

    def close(self):
        self.closed = True


def call(name, **fields):
    return {"id": name, "function": {"name": name, "arguments": json.dumps(fields)}}


def verdict(role, result="pass", problems=(), **changes):
    fields = dict(role=role, verdict=result, summary="Checked it.", not_checked="nothing", problems=list(problems),
                  full_checks="", path="", errors_tried="")
    if role == "probe":
        fields.update(full_checks="npm test, green.", path="Opened it\nand sent it.", errors_tried="No signal.")
    return call("submit", **dict(fields, **changes))


PROBLEM = {"file": "app.py", "line": 2, "problem": "Wrong.", "to_pass": "Fix it."}
PROOF = [call("read_diff", path="app.py", page=1), call("run", command="python3 -m unittest")]


def full_review():
    """The turns of an honest review: the proof, then one verdict at a time."""
    return [PROOF] + [[verdict(role)] for role in ROLES]


class Model:
    """Stands in for OpenRouter: gives each scripted turn once, then keeps talking without a result."""

    def __init__(self, *turns, served=KIMI, cost=0.01):
        self.turns, self.served, self.cost, self.sent = list(turns), served, cost, []

    def __call__(self, url, body=None, auth=False, timeout=0):
        self.sent.append(json.loads(json.dumps(body)))
        turn = self.turns.pop(0) if self.turns else []
        if isinstance(turn, Exception):
            raise turn
        reply = {"model": self.served, "usage": {"cost": self.cost}, "choices": [{
            "finish_reason": "tool_calls" if turn else "stop",
            "message": {"role": "assistant", "content": "", "tool_calls": turn}}]}
        if isinstance(turn, Broken):
            reply["choices"][0]["message"]["tool_calls"] = list(turn)
            turn.damage(reply, reply["choices"][0])
        return reply


class Broken(list):
    """A turn whose calls are all there, in a reply that says it did not end well."""

    def __init__(self, calls, damage):
        super().__init__(calls)
        self.damage = damage


# Each way a reply can fail while its tool calls still look fine.
DAMAGE = {
    "error": lambda reply, choice: choice.update(finish_reason="error", error={"message": "died"}),
    "error beside a normal end": lambda reply, choice: choice.update(error={"message": "died"}),
    "error on the reply": lambda reply, choice: reply.update(error={"message": "died"}),
    "cut off": lambda reply, choice: choice.update(finish_reason="length"),
    "filtered": lambda reply, choice: choice.update(finish_reason="content_filter"),
    "refused": lambda reply, choice: choice["message"].update(refusal="Request refused"),
    "no end": lambda reply, choice: choice.pop("finish_reason"),
    "two answers": lambda reply, choice: reply["choices"].append(choice),
    "not the assistant": lambda reply, choice: choice["message"].update(role="user"),
    "a call that is not one": lambda reply, choice: choice["message"]["tool_calls"].append("submit"),
}


def talk(model, roles=("critic",), budget=1.0, box=None, clock=lambda: 0):
    work = tool.Review(box or FakeBox(), KIMI, 2.0, 10.0, list(roles), budget, call=model, clock=clock)
    with mock.patch.object(tool.time, "sleep"):
        work.talk("Review this.")
    return work


class ResultTests(unittest.TestCase):
    def test_pass_with_proof_is_taken(self):
        work = talk(Model(PROOF, [verdict("critic")]))
        self.assertEqual(work.results["critic"]["verdict"], "pass")
        self.assertIn("`python3 -m unittest` (exit 0)", work.results["critic"]["notes"])

    def test_pass_without_proof_is_never_taken(self):
        failing = FakeBox()
        failing.exit = 1
        cases = {"nothing read": ([PROOF[1]], verdict("critic"), None), "nothing run": ([PROOF[0]], verdict("critic"), None),
                 "only failed commands": (PROOF, verdict("critic"), failing),
                 "open problems": (PROOF, verdict("critic", problems=[PROBLEM]), None),
                 "unknown verdict": (PROOF, verdict("critic", "approved"), None),
                 "another role": (PROOF, verdict("shield"), None)}
        for name, (proof, answer, box) in cases.items():
            with self.subTest(name), self.assertRaises(tool.Stopped):
                talk(Model(proof, [answer]), box=box)

    def test_a_verdict_sent_before_reading_the_answers_is_never_taken(self):
        for turn in (PROOF + [verdict("critic")], [verdict("critic")] + PROOF):  # with its own proof
            with self.assertRaises(tool.Stopped):
                talk(Model(turn))
        rushed = Model(PROOF, [verdict(role) for role in ROLES])  # before the later checklists were shown
        with self.assertRaises(tool.Stopped):
            talk(rushed, roles=ROLES)
        model = Model(*full_review())
        self.assertEqual(set(talk(model, roles=ROLES).results), set(ROLES))
        self.assertIn("ran python3 -m unittest", json.dumps(model.sent[1]))  # the answer arrived before the verdict
        self.assertIn("Now do the shield role", json.dumps(model.sent[2]))

    def test_a_probe_pass_must_say_what_it_ran(self):
        for field in ("full_checks", "path", "errors_tried", "not_checked"):
            for bare in (" ", "none", "n/a"):
                with self.subTest(field, bare=bare), self.assertRaises(tool.Stopped):
                    talk(Model(PROOF, [verdict("probe", **{field: bare})]), roles=["probe"])
        with self.assertRaises(tool.Stopped):  # said in the summary, which is not where it goes
            talk(Model(PROOF, [verdict("probe", path="", summary="Fine.\nPath: opened it.")]), roles=["probe"])
        model = Model(PROOF, [verdict("probe", path="n/a")], [verdict("probe")])  # told what is missing, then it answers
        notes = talk(model, roles=["probe"]).results["probe"]["notes"]
        self.assertIn("or why they do not apply: Path.", json.dumps(model.sent[2]))
        self.assertIn("\nFull checks: npm test, green.\nPath: Opened it and sent it.\nErrors tried: No signal.\n"
                      "Not tested: nothing\n", notes)
        failed = talk(Model([verdict("probe", "fail", [PROBLEM], path="", full_checks="")]), roles=["probe"])
        self.assertEqual(failed.results["probe"]["verdict"], "fail")

    def test_the_probe_lines_can_be_left_out_of_everything_but_a_probe_pass(self):
        old = dict(summary="Checked it.", not_checked="nothing")
        for role in ROLES:
            with self.subTest(role):
                fail = call("submit", role=role, verdict="fail", problems=[PROBLEM], **old)
                self.assertEqual(talk(Model([fail]), roles=[role]).results[role]["verdict"], "fail")
        passed = call("submit", role="critic", verdict="pass", problems=[], **old)
        self.assertTrue(talk(Model(PROOF, [passed]), roles=["critic"]).results)
        model = Model(PROOF, [call("submit", role="probe", verdict="pass", problems=[], **old)], [verdict("probe")])
        self.assertTrue(talk(model, roles=["probe"]).results)
        self.assertIn("apply: Full checks, Path, Errors tried.", json.dumps(model.sent[2]))

    def test_a_role_is_only_decided_after_its_own_checklist(self):
        model = Model(PROOF, *[[verdict(role)] for role in ("shield", "probe", "critic", "probe", "shield", "probe")])
        work = talk(model, roles=ROLES)
        self.assertEqual(list(work.results), list(ROLES))
        self.assertEqual(model.turns, [])  # both early shield and probe verdicts, and the second probe, were refused
        with self.assertRaises(tool.Stopped):
            talk(Model(PROOF, [verdict("shield")], [verdict("probe")]), roles=ROLES)

    def test_roles_are_named_once(self):
        for roles in ("critic,critic", "critic,merge", ""):
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                tool.main(["--pr", "24", "--roles", roles])

    def test_every_page_of_a_long_change_must_be_read(self):
        box = FakeBox()
        box.diffs["big.py"] = "x" * (tool.PAGE + 1)
        with self.assertRaises(tool.Stopped):
            talk(Model(PROOF + [call("read_diff", path="big.py", page=1)], [verdict("critic")]), box=box)
        pages = [call("read_diff", path="big.py", page=n) for n in (1, 2)]
        self.assertTrue(talk(Model(PROOF + pages, [verdict("critic")]), box=box).results)

    def test_a_page_that_was_not_shown_is_not_read(self):
        for page in (1.0, True, "1", None, 0, 2, -1):
            work = tool.Review(FakeBox(), KIMI, 1, 1, ["critic"], 1)
            answer = work.handle(call("read_diff", path="app.py", page=page))
            self.assertNotIn("+two", answer)
            self.assertEqual(work.unread, {("app.py", 1)}, page)

    def test_every_field_must_have_its_own_type(self):
        fine = dict(role="critic", verdict="fail", summary="s", not_checked="n", problems=[PROBLEM],
                    full_checks="", path="", errors_tried="")
        for change in ({"problems": "x"}, {"problems": ["x"]}, {"problems": [dict(PROBLEM, line=2.0)]}, {"summary": None},
                       {"problems": [{"file": "app.py"}]}, {"extra": 1}):
            work = tool.Review(FakeBox(), KIMI, 1, 1, ["critic"], 1)
            self.assertIn("could not be read", work.handle(call("submit", **dict(fine, **change))))
            self.assertEqual(work.results, {})
        self.assertIn("Taken", work.handle(call("submit", **fine)))

    def test_a_change_to_only_the_lock_file_must_be_read(self):
        box = FakeBox()
        box.diffs = {"package-lock.json": "+lock\n"}
        worked = [call("run", command="npm test")]
        with self.assertRaises(tool.Stopped):
            talk(Model(worked, [verdict("critic")]), box=box)
        self.assertTrue(talk(Model(worked + [call("read_diff", path="package-lock.json", page=1)], [verdict("critic")]),
                             box=box).results)

    def test_a_limit_that_is_not_a_real_amount_is_refused(self):
        for price in ("nan", "inf", "0", "-1", "two"):
            with self.subTest(price), self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                tool.main(["--pr", "24", "--max-price", price])
        for cost in (float("nan"), float("inf"), -1, "0.01", None, False, True):  # counted as the most it could have cost
            work = talk(Model(PROOF, [verdict("critic")], cost=cost), budget=5.0)
            self.assertGreater(work.spent, 0.3)
            self.assertLess(work.spent, 5)

    def test_fail_needs_a_problem_and_keeps_its_place(self):
        with self.assertRaises(tool.Stopped):
            talk(Model([verdict("critic", "fail")]))
        work = talk(Model([verdict("critic", "fail", [PROBLEM])]))
        self.assertIn("app.py line 2: Wrong. To pass: Fix it.", work.results["critic"]["notes"])

    def test_wrong_model_refusal_budget_and_time_end_without_a_result(self):
        good = [PROOF, [verdict("critic")]]
        refused = tool.openrouter.Refused("OpenRouter HTTP 429: busy")
        for name, model, more in (
                ("another model answers", Model(*good, served=MINIMAX), {}),
                ("no model named", Model(*good, served=None), {}),
                ("refused every time", Model(refused, refused, refused), {}),
                ("no budget left", Model(*good), {"budget": 0.01}),
                ("budget used up on the way", Model(PROOF, [verdict("critic")], cost=0.95), {}),
                ("last answer goes over the budget", Model(PROOF, [verdict("critic")], cost=0.6), {}),
                ("last answer comes too late", Model(*good), {"clock": iter([0, 0, 0, 0, tool.MAX_SECONDS + 1]).__next__}),
                ("out of time", Model(*good), {"clock": iter(range(0, 10 ** 6, tool.MAX_SECONDS + 1)).__next__})):
            with self.subTest(name), self.assertRaises(tool.Stopped):
                talk(model, **more)

    def test_a_failed_reply_is_asked_again_and_paid_for(self):
        turns = [Broken(PROOF, DAMAGE["error"]), PROOF, Broken([verdict("critic")], DAMAGE["cut off"]), [verdict("critic")]]
        work = talk(Model(*turns, cost=0.1), budget=2.0)
        self.assertEqual(list(work.results), ["critic"])
        self.assertAlmostEqual(work.spent, 0.4)
        self.assertEqual(len(work.commands), 1)  # the failed reply's calls were never run
        model = Model(Broken(PROOF, DAMAGE["refused"]), PROOF, [verdict("critic")])
        with self.assertRaisesRegex(tool.Stopped, "refused"):
            talk(model)
        self.assertEqual(len(model.sent), 1)  # a refusal is not asked again

    def test_a_short_outage_is_retried(self):
        self.assertTrue(talk(Model(tool.openrouter.Refused("HTTP 503"), PROOF, [verdict("critic")])).results)

    def test_a_broken_call_gets_an_answer_and_the_review_goes_on(self):
        broken = [{"id": "x", "function": {"name": "run", "arguments": "{oops"}}, call("merge"), call("run", wrong=1)]
        self.assertTrue(talk(Model(broken, PROOF, [verdict("critic")])).results)

    def test_reads_stay_inside_the_checkout(self):
        box = FakeBox()
        os.symlink("/etc/passwd", os.path.join(box.repo, "link"))
        work = tool.Review(box, KIMI, 1, 1, ["critic"], 1)
        self.assertEqual(work.read_file("app.py", 2, 9), "2  two")
        for path in ("../../etc/passwd", "/etc/passwd", "link"):
            self.assertEqual(work.read_file(path, 1, 5), "No such file.")
        with open(os.path.join(work.box.repo, "huge"), "w", encoding="utf-8") as fh:
            fh.truncate(6 << 20)
        self.assertIn("too big", work.read_file("huge", 1, 5))

    def test_keys_never_reach_the_model_or_the_pull_request(self):
        key = "ghp_" + "a1B2" * 9
        with mock.patch.dict(os.environ, {"SOME_API_KEY": "plain-value-123"}):
            model = Model(PROOF + [call("run", command="echo plain-value-123 " + key)], [verdict("critic")])
            work = talk(model)
        for text in (json.dumps(model.sent[1]["messages"][3:]), work.results["critic"]["notes"]):
            answers = text.split('"role": "tool"', 1)[-1]
            self.assertNotIn(key, answers)
            self.assertNotIn("plain-value-123", answers)


class ModelChoiceTests(unittest.TestCase):
    def test_best_model_first_then_the_next_when_it_is_down(self):
        self.assertEqual(tool.pick_model([endpoint(MINIMAX), endpoint(KIMI)])[0], KIMI)
        self.assertEqual(tool.pick_model([endpoint(MINIMAX)])[0], MINIMAX)

    def test_no_model_without_private_affordable_tool_use(self):
        for zdr in ([], [endpoint(KIMI, price=50)], [endpoint(KIMI, supported_parameters=[])],
                    [endpoint("openai/gpt-6"), endpoint("anthropic/claude-opus-5.6")]):
            with self.assertRaises(tool.Stopped):
                tool.pick_model(zdr)

    def test_listed_models_are_all_from_outside_companies(self):
        for model, _, _ in tool.MODELS:
            self.assertTrue(tool.board.outside_model(tool.seat_for(model), model))
            self.assertFalse(tool.openrouter.is_excluded(model))
        # Its final passes count only while the board lists the same models.
        self.assertEqual({m[0] for m in tool.MODELS}, set(tool.board.FINAL_MODELS["openrouter"]))


SECTION = 37  # the ordinary section every job here is under, unless a test says otherwise
PARENT = "https://api.github.com/repos/%s/issues/%%d" % tool.board.DEFAULT_REPO


def part(number, repo=tool.board.DEFAULT_REPO, **changes):
    """A sub-issue, the way GitHub lists it."""
    return dict({"number": number, "title": "Part %d" % number, "body": "Only part %d says this." % number, "state": "closed",
                 "state_reason": "completed", "repository_url": "https://api.github.com/repos/" + repo}, **changes)


def without(key, sub):
    return {k: v for k, v in sub.items() if k != key}


class PullRequest(github.FakeGitHub):
    """A risky section PR into main, built by one company, already passed by a second seat of that company."""

    def __init__(self, provider, native_pass=True):
        seat = tool.board.AI_SEATS[provider][0]
        body = "Fixes #12\nBuilder seat: %s\nBuilder provider: %s\nBuilder model: %s\nRisky: yes" % (
            seat, provider, github.BUILT_ON[provider])
        passes = [github.result_comment(i, role, HEAD, seat + "-2", provider, "pass") for i, role in enumerate(ROLES, 1)]
        # What the gate also wants on a section PR. It is always here, so these tests turn on the reviews alone.
        plan = github.result_comment(20, "plan-check", HEAD, seat + "-2", provider, "pass", final=False, notes=github.PLAN)
        super().__init__(body=body, comments=[plan] + (passes if native_pass else []), checks=github.PHONES, issues={12: {"title": "Job", "labels": []}},
                         issue_comments={12: [{"id": 1, "body": body, "author_association": "OWNER"}]})
        self.source, self.private = tool.board.DEFAULT_REPO, False
        self.title, self.branch, self.files, self.unlisted = "Change", "section/offline-maps", ["app/look/sun.ts"], 0
        self.left_out = {}  # {the end of a path: the field GitHub leaves out of its answer}
        self.section_title, self.section_text, self.section_parent = "Section: offline-maps", "Only the section says this.", None

    def __call__(self, method, path, token, body=None):
        answer = self.answer(method, path, token, body)
        return next((without(key, answer) for end, key in self.left_out.items() if path.endswith(end)), answer)

    def answer(self, method, path, token, body):
        if path == "/repos/" + tool.board.DEFAULT_REPO:
            return {"private": self.private}
        if path.endswith("/issues/%d" % SECTION):
            section = {"number": SECTION, "title": self.section_title, "body": self.section_text, "labels": []}
            return dict(section, parent_issue_url=self.section_parent) if self.section_parent else section
        try:
            answer = super().__call__(method, path, token, body)
        except github.pr.Refused as err:  # that file loads its own copy of post_result
            raise tool.board.Refused(str(err), status=404 if str(err) == "404" else None)
        if method == "GET" and re.search(r"/issues/\d+$", path):
            answer = {"number": int(path.rsplit("/", 1)[1]), "body": None, "parent_issue_url": PARENT % SECTION, **answer}
            if answer["parent_issue_url"] is None:  # GitHub leaves it out when there is no parent
                del answer["parent_issue_url"]
        if method == "GET" and "/pulls/" in path and "/files" not in path:
            answer["title"], answer["changed_files"] = self.title, len(self.files) + self.unlisted
            answer["head"]["ref"] = self.branch
            answer["head"]["repo"] = {"id": 1, "full_name": self.source}
        return answer


class WholeRunTests(unittest.TestCase):
    """The real lease, result and gate code, with GitHub, the box and the model faked."""

    def run_tool(self, fake, model, credit=5.0, own_copy=lambda: None, moved=(), line="+moved", final=True):
        self.box, self.asked = FakeBox(), []  # what was asked of OpenRouter before the review itself
        self.box.diffs.update({path: line + "\n" for path in moved})
        out = io.StringIO()
        ordinary = re.compile(limits.ORDINARY.pattern + r"|app\.py")  # the stand-in box's one ordinary file
        with mock.patch.object(tool.board, "api", fake), mock.patch.object(tool.board, "get_token", lambda: "t"), \
                mock.patch.object(tool.board, "check_git_trust", lambda repo: None), \
                mock.patch.object(tool.openrouter, "zdr_list", lambda: self.asked.append("models") or [endpoint(KIMI)]), \
                mock.patch.object(tool.openrouter, "http_json", model), \
                mock.patch.object(limits, "ORDINARY", ordinary), \
                mock.patch.object(tool, "Sandbox", lambda *_: self.box), \
                mock.patch.object(tool, "money_left", lambda: self.asked.append("credit") or credit), mock.patch.object(tool, "check_own_copy", own_copy), \
                mock.patch.object(tool.time, "sleep"), contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = tool.main(["--pr", "24", "--post"] + ["--final"] * final)
            gate = tool.board.main(["gate", "--pr", "24"])
        return code, gate, out.getvalue()

    def test_one_company_plus_openrouter_opens_the_gate(self):
        for only in ("claude", "gpt"):
            with self.subTest(only + " only"):
                fake = PullRequest(only)
                model = Model(*full_review())
                code, gate, out = self.run_tool(fake, model)
                self.assertEqual((code, gate), (0, 0), out)
                self.assertTrue(self.box.closed)
                self.assertNotIn("Only the section says this", str(model.sent))  # read here, never sent

    def test_a_run_whose_passes_would_not_count_stops_before_it_costs_anything(self):
        fake, model = PullRequest("claude"), Model(*full_review())
        code, _, out = self.run_tool(fake, model, final=False)
        self.assertEqual((code, self.asked, model.sent, fake.posted), (1, [], [], []), out)
        self.assertIn("Add --final", out)

    def test_a_lesson_about_a_closed_area_stops_before_anything_is_asked(self):
        fake, model = PullRequest("claude"), Model(*full_review())
        code, _, out = self.run_tool(fake, model, moved=["metrics/lessons/2026-12-30-605-edge.md"],
                                     line="new file mode 100644\n@@ -0,0 +1 @@\n+- | what: login requires 6 digits")
        self.assertEqual((code, self.asked, model.sent, fake.posted), (1, [], [], []), out)
        self.assertIn("touches sign-in (a line in the change to metrics/lessons/2026-12-30-605-edge.md)", out)

    def test_openrouter_alone_is_not_two_checkers(self):
        code, gate, out = self.run_tool(PullRequest("claude", native_pass=False), Model(*full_review()))
        self.assertEqual((code, gate), (0, 1))
        self.assertIn("- critic: needs 2 pass", out)
        self.assertNotIn("- phones:", out)
        self.assertNotIn("- plan-check:", out)

    def test_a_failed_role_is_posted_and_closes_the_gate(self):
        turns = [PROOF, [verdict("critic", "fail", [PROBLEM])], [verdict("shield")], [verdict("probe")]]
        self.assertEqual(self.run_tool(PullRequest("gpt"), Model(*turns))[:2], (2, 1))

    def test_an_unfinished_review_posts_no_result(self):
        fake = PullRequest("claude")
        code, gate, _ = self.run_tool(fake, Model(PROOF, [verdict("critic")]))
        self.assertEqual((code, gate), (1, 1))
        self.assertFalse([c for c in fake.posted if "questing-result" in c["body"]])
        self.assertTrue(self.box.closed)

    def test_a_reply_that_did_not_end_well_decides_nothing(self):
        for name, damage in DAMAGE.items():
            for at in range(4):  # the proof, or any one of the three verdicts
                with self.subTest(name, at=at):
                    turns = full_review()
                    turns[at] = Broken(turns[at], damage)
                    fake = PullRequest("claude")
                    code, gate, _ = self.run_tool(fake, Model(*turns))
                    self.assertEqual((code, gate), (1, 1))
                    self.assertFalse([c for c in fake.posted if "questing-result" in c["body"]])

    def test_a_page_asked_for_in_a_broken_way_posts_no_result(self):
        fake = PullRequest("claude")
        broken = [call("read_diff", path="app.py", page=1.0), PROOF[1]]
        code, gate, _ = self.run_tool(fake, Model(broken, *full_review()[1:]))
        self.assertEqual((code, gate), (1, 1))
        self.assertFalse([c for c in fake.posted if "questing-result" in c["body"]])

    def test_a_new_version_during_the_review_posts_no_result(self):
        fake = PullRequest("claude")
        model = Model(*full_review())

        def move_then_answer(*args, **kwargs):
            fake.head = "c" * 40
            return model(*args, **kwargs)
        code, gate, _ = self.run_tool(fake, move_then_answer)
        self.assertEqual((code, gate), (1, 1))
        self.assertFalse([c for c in fake.posted if "questing-result" in c["body"]])

    def test_forks_closed_pull_requests_and_private_code_are_never_sent(self):
        fork, closed, private = PullRequest("claude"), PullRequest("claude"), PullRequest("claude")
        fork.source, closed.state, private.private = "someone/Questing", "closed", True
        for fake in (fork, closed, private):
            model = Model()
            self.assertEqual(self.run_tool(fake, model)[0], 1)
            self.assertEqual((model.sent, fake.posted), ([], []))

    def test_sensitive_changes_are_refused_before_anything_is_sent(self):
        cases = {
            "a file": dict(files=["app/look/sun.ts", "server/src/accounts/codes.ts"]),
            "the section": dict(branch="section/payments-a"),
            "the title": dict(title="Contract change: the ID check opens a page"),
            "the job": dict(issues={12: {"title": "safety-sos Y1: alerts", "labels": []}}),
            "a job only GitHub links": dict(links=[13], issues={12: {"title": "Job", "labels": []}, 13: {"title": "accounts A3", "labels": []}}),
            "a job that mentions it": dict(issues={12: {"title": "Job", "labels": []}, 13: {"title": "Card hold", "labels": []}},
                                           body="Fixes #12\nPart of #13"),
            "a job named the GitHub way": dict(issues={12: {"title": "Job", "labels": []}, 13: {"title": "Card hold", "labels": []}},
                                               body="Fixes #12\nPart of GH-13"),
            "a job named by its path": dict(issues={12: {"title": "Job", "labels": []}, 13: {"title": "Card hold", "labels": []}},
                                            body="Fixes #12\nPart of /issues/13"),
            "the job's section": dict(issues={12: {"title": "Part 1", "parent_issue_url": PARENT % 14, "labels": []},
                                              14: {"title": "payments-services part A", "labels": []}}),
            "the section's text": dict(issues={12: {"title": "Part 1", "parent_issue_url": PARENT % 14, "labels": []},
                                               14: {"title": "Finishing touches", "body": "Release the card hold.", "labels": []}}),
            "a job with no section": dict(issues={12: {"title": "Job", "parent_issue_url": None, "labels": []}}),
            "a section in another repo": dict(issues={12: {"title": "Job", "labels": [],
                                                           "parent_issue_url": "https://api.github.com/repos/docs/example/issues/%d" % SECTION}}),
            "a job with no section, whose only parts are in another repo": dict(
                issues={12: {"title": "Job", "parent_issue_url": None, "labels": []}}, subs={12: [part(13, "docs/example")]}),
            "a job whose parts can't be read": dict(issues={12: {"title": "Job", "parent_issue_url": None, "labels": []}},
                                                    subs={12: github.pr.Refused("GitHub answered 502")}),
            "a job with a part that can't be read": dict(issues={12: {"title": "Job", "parent_issue_url": None, "labels": []}},
                                                         subs={12: [part(13), {"number": 14}]}),
            "a section that is a pull request": dict(issues={12: {"title": "Job", "parent_issue_url": PARENT % 14, "labels": []},
                                                             14: {"title": "Look", "pull_request": {}, "labels": []}}),
            "a section that can't be read": dict(issues={12: {"title": "Job", "parent_issue_url": PARENT % 99, "labels": []}}),
            "no job at all": dict(links=[], body="A change with no job."),
            "only a job that is another's": dict(
                links=[], body="See #13", issues={13: {"title": "Look", "labels": []}},
                issue_comments={13: [{"id": 2, "body": "Branch or PR: PR #99", "author_association": "OWNER"}]}),
            "only a mention": dict(links=[], body="See #13", issues={13: {"title": "Look", "labels": []}}),
            "only another repo's job": dict(links=[], body="See docs/example#12"),
            "the description": dict(body="Fixes #12\nBuilder seat: duet\nAlso changes how people sign in."),
            "the job's text": dict(issues={12: {"title": "Job", "body": "Release the card hold.", "labels": []}}),
            "a file nobody listed": dict(files=["server/src/new-thing/a.ts"]),
            "files GitHub left out": dict(unlisted=1),
            "no files": dict(files=[]),
        }
        for name, change in cases.items():
            with self.subTest(name):
                fake, model = PullRequest("claude"), Model(*full_review())
                vars(fake).update(change)
                code, _, out = self.run_tool(fake, model)
                self.assertEqual((code, self.asked, model.sent, fake.posted), (1, [], [], []), out)
                self.assertIn("never go to OpenRouter. GPT, Grok or Claude can check it", out)
                self.assertIn("Nothing was sent", out)
                self.assertNotRegex(out.split("Nothing was sent")[0], "Skyy|human")  # it must not send anyone to a person who doesn't review code

    # What a section's pull request says when it names no job of the section.
    ALONE = dict(body=PullRequest("claude").body.replace("Fixes #12", "Fixes #%d" % SECTION), links=[SECTION])

    def whole_section(self, **change):
        """A section's pull request into main. It finishes its own section and that section's part."""
        fake = PullRequest("claude")
        fake.body = fake.body.replace("Fixes #12", "Fixes #%d\nFixes #12" % SECTION)
        fake.subs, fake.files = {SECTION: [part(12)]}, ["app/look/sun.ts", "app/offline/refresh.ts", "app/ui/toast.tsx"]
        fake.issue_comments[SECTION] = fake.issue_comments[12]
        vars(fake).update(change)
        return fake

    def test_a_whole_section_with_only_allowed_files_is_checked(self):
        deep = {SECTION: [part(12), part(13, body=None)], 12: [part(14)]}
        for name, change in {"with its part": {}, "alone": self.ALONE, "with parts under parts": dict(self.ALONE, subs=deep)}.items():
            with self.subTest(name):
                fake, model = self.whole_section(**change), Model(*full_review())
                code, _, out = self.run_tool(fake, model)
                self.assertEqual((code, self.asked), (0, ["credit", "models"]), out)
                self.assertNotIn("Only the section says this", str(model.sent))  # read here, never sent
                self.assertNotIn("Section: offline-maps", str(model.sent))
                self.assertNotRegex(str(model.sent), r"Only part \d+ says this|Part \d")

    def test_every_part_of_a_section_is_checked_like_a_job(self):
        """The pull request names only its section here, so nothing but the list of parts can give these away."""
        across = part(13, "docs/example")
        for name, subs in {
                "a part's title": {SECTION: [part(12), part(13, title="Tipping")]},
                "a part's text": {SECTION: [part(12), part(13, body="Release the card hold.")]},
                "a part that is still open": {SECTION: [part(12, state="open", state_reason=None, title="accounts A3: sign-in code")]},
                "the title of a part under a part": {SECTION: [part(12)], 12: [part(13)], 13: [part(14, title="ID check")]},
                "the text of a part under a part": {SECTION: [part(12)], 12: [part(13)], 13: [part(14, body="The panic button.")]},
                "the last of many parts": {SECTION: [part(n) for n in range(100, 250)] + [part(250, title="Tipping")]},
                "a part in another repo": {SECTION: [part(12), across]},
                "a part under a part in another repo": {SECTION: [part(12)], 12: [across]},
                "a part with no title": {SECTION: [part(12), without("title", part(13))]},
                "a part with no text field": {SECTION: [part(12), without("body", part(13))]},
                "parts under a part that can't be read": {SECTION: [part(12)], 12: github.pr.Refused("GitHub answered 502")},
        }.items():
            with self.subTest(name):
                self.assert_refused(self.whole_section(**self.ALONE, subs=subs))

    def test_a_part_that_is_named_too_is_never_sent(self):
        """Job 12 comes before its section and job 50 after it, so the order of the links can't matter."""
        jobs = {n: {"title": "Named job %d" % n, "body": "Only job %d itself says this." % n, "labels": []} for n in (12, 50)}
        fake = self.whole_section(subs={SECTION: [part(12), part(13)], 13: [part(50)]}, issues=jobs)
        fake.body += "\nFixes #50"
        fake.issue_comments[50] = fake.issue_comments[12]
        model = Model(*full_review())
        code, _, out = self.run_tool(fake, model)
        self.assertEqual((code, self.asked), (0, ["credit", "models"]), out)
        self.assertNotRegex(str(model.sent), r"Named job|Only job \d+ itself|Only part|Part \d|<job_issue>")
        for number in jobs:  # its own text is still checked, even where the list of parts has another
            bad = {**jobs, number: dict(jobs[number], body="Release the card hold.")}
            with self.subTest(number):
                fake.issues, fake.posted = bad, []
                self.assert_refused(fake)

    def test_every_copy_of_a_text_is_checked(self):
        """One issue can be read twice in a run. The bad copy counts whichever comes first."""
        good, bad = part(50), part(50, body="Release the card hold.")
        for name, subs in {"listed twice, bad first": {SECTION: [part(12), bad, good]},
                           "listed twice, bad last": {SECTION: [part(12), good, bad]},
                           "under both links, bad first": {12: [bad], SECTION: [part(12), good]},
                           "under both links, bad last": {12: [good], SECTION: [part(12), bad]}}.items():
            with self.subTest(name):
                self.assert_refused(self.whole_section(subs=subs))
        for bad_read in (0, 1):  # job 12 reads the section, and then the section is read by its own link
            fake, reads = self.whole_section(), []

            class Changing(type(fake)):
                def answer(self, method, path, token, body):
                    found = super().answer(method, path, token, body)
                    if path.endswith("/issues/%d" % SECTION):
                        reads.append(path)
                        found["body"] = "Release the card hold." if len(reads) == bad_read + 1 else "Fine."
                    return found
            fake.__class__ = Changing
            with self.subTest("section", bad_read=bad_read):
                self.assert_refused(fake)
                self.assertGreater(len(reads), 1)

    def test_a_job_named_alone_is_still_sent(self):
        fake, model = PullRequest("claude"), Model(*full_review())
        fake.issues[12]["body"] = "Only job 12 itself says this."
        self.assertEqual(self.run_tool(fake, model)[0], 0)
        self.assertIn("Only job 12 itself says this.", str(model.sent))

    def test_a_record_without_its_title_or_text_is_refused_and_an_empty_text_is_not(self):
        mention = PullRequest("claude").body + "\nSee #13"
        for name, end, change in (("the pull request", "/pulls/24", {}), ("its job", "/issues/12", {}),
                                  ("its job's section", "/issues/%d" % SECTION, {}),
                                  ("a job it only mentions", "/issues/13", dict(body=mention))):
            for key in ("title", "body"):
                with self.subTest(name, missing=key):
                    fake = PullRequest("claude")
                    fake.issues[13] = {"title": "Another job", "labels": []}
                    vars(fake).update(change, left_out={end: key})
                    self.assert_refused(fake, "GitHub's answer for PR #24 could not be read"
                                        if (name, key) == ("the pull request", "body") else self.NEVER_SENT)
        for key in ("title", "body"):
            with self.subTest("a whole section", missing=key):
                self.assert_refused(self.whole_section(**self.ALONE, left_out={"/issues/%d" % SECTION: key}))
        fake = self.whole_section(**self.ALONE, section_text=None, subs={SECTION: [part(12, body=None)]})
        code, _, out = self.run_tool(fake, Model(*full_review()))
        self.assertEqual((code, self.asked), (0, ["credit", "models"]), out)

    def test_a_job_with_parts_of_its_own_is_checked_with_them(self):
        fake = PullRequest("claude")
        fake.subs = {12: [part(13)]}
        code, _, out = self.run_tool(fake, Model(*full_review()))
        self.assertEqual((code, self.asked), (0, ["credit", "models"]), out)
        fake = PullRequest("claude")
        fake.subs = {12: [part(13, title="Tipping")]}
        self.assert_refused(fake)

    NEVER_SENT = "never go to OpenRouter. GPT, Grok or Claude can check it"

    def assert_refused(self, fake, says=NEVER_SENT):
        """Refused by the rule, before OpenRouter is asked anything."""
        model = Model(*full_review())
        code, _, out = self.run_tool(fake, model)
        self.assertEqual((code, self.asked, model.sent, fake.posted), (1, [], [], []), out)
        self.assertIn(says, out)
        self.assertIn("Nothing was sent" if says == self.NEVER_SENT else "Nothing was posted", out)

    def test_a_whole_section_with_anything_else_is_refused_before_anything_is_sent(self):
        files = self.whole_section().files
        for name, change in {
                "one other file": dict(files=files + ["app/App.tsx"]),
                "one posting file": dict(files=files + ["app/screens/posting/form.tsx"]),
                "its title": dict(section_title="Section: payments"),
                "its description": dict(section_text="Release the card hold."),
                "its title, when it is named alone": dict(self.ALONE, section_title="Section: payments"),
                "its description, when it is named alone": dict(self.ALONE, section_text="Release the card hold."),
                "only a mention of it": dict(self.ALONE, body=self.ALONE["body"].replace("Fixes", "See"), links=[]),
                "its part's title": dict(issues={12: {"title": "Tipping", "labels": []}}),
                "no parts": dict(subs={}),
                "only parts in another repo": dict(subs={SECTION: [part(12, "docs/example")]}),
                "a parent in another repo": dict(section_parent="https://api.github.com/repos/docs/example/issues/1"),
                "parts that can't be read": dict(subs={SECTION: github.pr.Refused("GitHub answered 502")}),
        }.items():
            with self.subTest(name):
                self.assert_refused(self.whole_section(**change))

    def test_a_sensitive_file_seen_only_in_the_exact_version_is_refused(self):
        fake, model = PullRequest("claude"), Model(*full_review())  # GitHub names only the new place of a moved file
        code, _, out = self.run_tool(fake, model, moved=["app/session/sign-in.ts"])
        self.assertEqual((code, self.asked, model.sent, fake.posted), (1, [], [], []))
        self.assertIn("touches sign-in (app/session/sign-in.ts)", out)
        self.assertTrue(self.box.closed)

    def test_a_sensitive_rule_inside_an_ordinary_file_is_refused(self):
        fake, model = PullRequest("claude"), Model(*full_review())
        code, _, out = self.run_tool(fake, model, moved=["app/screens/map/list.ts"], line='-  if (!isIdVerified) return refuse("x");')
        self.assertEqual((code, self.asked, model.sent, fake.posted), (1, [], [], []))
        self.assertIn("touches the ID check (a changed line in app/screens/map/list.ts)", out)
        self.assertTrue(self.box.closed)

    def test_a_job_of_another_pull_request_does_not_block_this_one(self):
        fake = PullRequest("claude")
        fake.issues[13] = {"title": "payments P1", "labels": []}
        fake.issue_comments[13] = [{"id": 2, "body": "Handoff note\nBranch or PR: PR #99", "author_association": "OWNER"}]
        fake.body += "\nSee #13 and #404"
        code, _, out = self.run_tool(fake, Model(*full_review()))
        self.assertEqual((code, self.asked), (0, ["credit", "models"]), out)

    def test_a_deleted_issue_does_not_end_the_review(self):
        class Deleted(PullRequest):
            def __call__(self, method, path, token, body=None):
                if re.search(r"/issues/19($|/)", path):
                    raise tool.board.Refused("GitHub answered 410", status=410)
                return super().__call__(method, path, token, body)
        fake = Deleted("claude")
        fake.body += "\nSee #19"
        code, _, out = self.run_tool(fake, Model(*full_review()))
        self.assertEqual((code, self.asked), (0, ["credit", "models"]), out)

    def test_jobs_that_cannot_be_read_end_the_review(self):
        for links in (tool.board.Refused("HTTP 500"), "malformed"):
            fake, model = PullRequest("claude"), Model(*full_review())
            fake.links = links
            code, _, out = self.run_tool(fake, model)
            self.assertEqual((code, self.asked, model.sent, fake.posted), (1, [], [], []), out)

    def test_an_outside_check_from_before_main_came_in_still_counts(self):
        old = "e" * 40
        for answer, stopped in ((("all", ""), True), (("none", "it is a new commit"), False)):
            fake, model = PullRequest("claude"), Model(*full_review())
            fake.comments.append(github.result_comment(51, "probe", old, "openrouter-minimax", "openrouter", "pass", model=MINIMAX))
            with mock.patch.object(tool.board, "judge_older", return_value={old: answer}):
                _, _, out = self.run_tool(fake, model)
            self.assertEqual("already has this version" in out, stopped, out)
            self.assertEqual(model.sent == [], stopped, out)

    def test_a_second_outside_check_never_starts(self):
        busy = github.lease_comment(50, "critic", HEAD, "openrouter-minimax", "openrouter")
        done = github.result_comment(51, "probe", HEAD, "openrouter-minimax", "openrouter", "pass", model=MINIMAX)
        for taken in (busy, done):
            fake, model = PullRequest("claude"), Model()
            fake.comments.append(taken)
            code, _, out = self.run_tool(fake, model)
            self.assertEqual((code, model.sent, fake.posted), (1, [], []))
            self.assertIn("already has this version", out)

    def test_another_repo_cannot_be_named(self):
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            tool.main(["--pr", "24", "--repo", "someone/private"])

    def test_no_credit_or_a_changed_reviewer_stops_before_any_lease(self):
        def changed():
            raise tool.Stopped("not the one on main")
        for case in ({"credit": 0.1}, {"own_copy": changed}):
            fake, model = PullRequest("claude"), Model()
            code, _, out = self.run_tool(fake, model, **case)
            self.assertEqual((code, model.sent, fake.posted), (1, [], []))
            self.assertIn("No result: ", out)


class LimitTests(unittest.TestCase):
    def test_each_area_is_named(self):
        for area, names in {
                "sign-in": ["server/src/accounts/codes.ts", "app/session/phone-store.ts", "app/screens/posting/signIn.tsx",
                            "server/src/services/sms/texts.ts", "section/accounts", "Fix log-out", "server/src/posting/auth.ts",
                            "shared/actions/settings.ts", "Keep people logged in", "Signed-in people", "tests/journeys/posting/authorize.ts"],
                "payments": ["server/src/services/payments/hold.ts", "app/screens/pay/tip.tsx", "shared/actions/pay.ts",
                             "section/hiring", "Release the card hold", "server/src/posting/stripe.ts", "PayButton.tsx",
                             "Tipping", "app/screens/posting/hired.tsx"],
                "the ID check": ["app/screens/accounts/id/start.tsx", "server/src/services/identity.ts", "section/id-check",
                                 "Contract change: the ID check opens a page and gives a reason", "app/ui/idCheck.tsx"],
                "safety features": ["shared/actions/safety.ts", "app/screens/safety/sos.tsx", "section/safety-sos",
                                    "Silent panic button", "app/screens/chat/report-sheet.tsx", "app/ui/SOSButton.tsx",
                                    "app/screens/chat/blocklist.ts", "Unsafe job", "section/disputes-and-admin"],
        }.items():
            for name in names:
                with self.subTest(name):
                    self.assertEqual(limits.area_of(name), area)
                    for refused in (limits.refusal(["app/look/sun.ts"], [name]), limits.refusal(["app/look/sun.ts", name], [])):
                        self.assertIn("touches %s (%s)" % (area, name), refused)

    def test_the_pull_request_that_got_through_is_refused(self):  # PR 156, Dec 26, 2026
        files = ["server/src/services/slots.ts", "shared/actions/accounts.ts", "tests/services.test.ts", "tests/services.ts"]
        self.assertIn("the ID check", limits.refusal(files, ["Contract change: the ID check opens a page and gives a reason"]))
        for path in files:  # any one of its files is enough
            self.assertIn("never go to OpenRouter", limits.refusal([path], ["Change", "claude/x", "main"]))

    def test_places_that_mix_areas_are_refused_as_unclear(self):
        for path in ("server/prisma/schema.prisma", "server/prisma/migrations/1_x/migration.sql", "package-lock.json",
                     "server/app/actions/[name]/route.ts", "server/src/actions/handlers.ts", "app/App.tsx",
                     "app/shell/front-door.tsx", "app/store/open.ts", "server/src/live/cancel/cancel.ts",
                     "shared/actions/live.ts", "server/src/live/done/refuse.ts", "shared/actions/posting.ts", "tools/cheap-ask/x.py",
                     "server/src/posting/post.ts", "server/src/search/query.ts", "server/src/chat/send.ts", "app/ui/field.tsx",
                     "app/screens/profile/me.tsx", "app/screens/posting/form.tsx", "tests/database.ts", "PARTS.md", "START-HERE.md", "shared/job-types.ts",
                     "shared/fields.ts",
                     ".github/workflows/full-checks.yml", "tools/openrouter-review/limits.py",
                     "tools/post-result/post_result.py", "x/app/look/sun.ts", "app/look", ""):
            with self.subTest(path):
                self.assertIn("can't tell", limits.refusal(["app/look/sun.ts", path], ["Change"]))
        self.assertIn("no changed files", limits.refusal([], ["Change"]))

    def test_only_the_look_pieces_that_were_read_are_allowed(self):
        for name in ("announce.ts", "arrive.tsx", "arrive.test.tsx", "button.tsx", "distance.tsx", "distance.test.tsx", "icon.tsx",
                     "light-tap.ts", "sheet.tsx", "skeleton.tsx", "states.tsx", "status-line.tsx",
                     "toast.tsx", "toast.test.tsx"):
            with self.subTest(name):
                self.assertIsNone(limits.refusal(["app/ui/" + name], ["Change"]))
        # Sign-out words, the box for phone numbers and codes, refusal reasons, and what goes with them. Then files nobody has read.
        for name in ("words.ts", "field.tsx", "typed-input.tsx", "typed-input.test.tsx", "controls.test.tsx", "sending-line.tsx",
                     "sheet.test.tsx", "states.test.tsx", "gallery/gallery.tsx", "testing.tsx", "README.md",
                     "new-piece.tsx", "id-verified-filter.tsx", "blocked-people.tsx", "sheet/pay.tsx", "gallery/toast.tsx", "toast.tsx/x"):
            with self.subTest(name):
                self.assertIn("never go to OpenRouter", limits.refusal(["app/ui/toast.tsx", "app/ui/" + name], ["Change"]))

    def test_the_rules_that_stay_closed_are_refused_in_a_look_piece_too(self):
        for line, area in (("+  if (!isIdVerified) return null;", "the ID check"),
                           ("+  const isBlocked = blockedBy.length > 0;", "safety features")):
            self.assertIn("touches " + area, limits.code_refusal({"app/ui/toast.tsx": line}))
        for path in ("server/src/search/id-verified.ts", "server/src/search/filter.ts", "app/screens/search/filters.tsx",
                     "server/src/posting/visibility.ts", "server/src/posting/checks.ts", "app/screens/posting/form.tsx"):
            with self.subTest(path):
                self.assertIn("never go to OpenRouter", limits.refusal([path], ["Change"]))

    def test_ordinary_work_still_gets_its_backup_check(self):
        files = ["app/look/sun.ts", "app/theme/colors.test.ts", "app/screens/map/list/list.tsx", "app/offline/refresh.ts",
                 "server/maps/build.ts", "shared/actions/maps.ts", "shared/job-suggestions.ts", "tools/stage-metrics/bench.py",
                 "tests/journeys/offline-maps/roads.phone.ts", "LESSONS.md", "metrics/lessons/2026-12-30-605-short-name.md"]
        names = ["Section offline-maps: saved roads", "section/offline-maps", "main", "offline-maps O1: Download this area"]
        self.assertIsNone(limits.refusal(files, names))
        ordinary = '+  who: "signed_in", pay: pay.nullable(), // a double tap is safe\n+ idVerifiedOnly: false, status: "dispute"\n+Blocked by: Foundation.'
        self.assertIsNone(limits.code_refusal({"server/src/posting/post.ts": ordinary + "\n isIdVerified is not a changed line"}))

    def test_only_a_lesson_file_is_allowed_beside_the_lessons(self):
        for path in ("metrics/speed-baseline.json", "metrics/lessons/run.py", "metrics/lessons/more/2026-12-30-605-short-name.md",
                     "metrics/lessons/2026-12-30-605-short-name.md.py", "app/metrics/lessons/2026-12-30-605-short-name.md",
                     "metrics/lessons/2026-12-30-short-name.md", "metrics/lessons/README.md"):
            with self.subTest(path):
                self.assertIn("never go to OpenRouter", limits.refusal(["LESSONS.md", path], ["Change"]))

    def lesson(self, *lines, head="new file mode 100644\nindex 0000000..1234567"):
        return "diff --git a/x b/x\n%s\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n%s\n" % (head, "\n".join(lines))

    def test_a_lesson_is_read_whatever_its_file_is_called(self):
        fine = "- 2026-12-30 | what: a tab jumped | why: a guess | root cause: no test | role: builder, in lessons.py:33 and `tools/a_b/x.test.ts`. " \
               "| again: 2026-12-29-605-tab-jumped-too"
        good, path = {"metrics/lessons/2026-12-30-605-a.md": self.lesson("+" + fine)}, "metrics/lessons/2026-12-30-605-edge.md"
        self.assertIsNone(limits.lesson_refusal(dict(good, **{path: self.lesson("+" + fine, "-" + fine), "app/look/sun.ts": "+login"})))
        for area, words in {"sign-in": ("login requires 6 digits", "a session ended"), "payments": ("pay must be positive", "a refund"),
                            "safety features": ("trip sharing must stop immediately",), "the ID check": ("the ID check passed",)}.items():
            for where in (path, "LESSONS.md"):
                for sign in "+- ":
                    with self.subTest(sign + words[0], where=where):
                        for text in words:
                            self.assertIn("touches %s (a line in the change to %s)" % (area, where),
                                          limits.lesson_refusal(dict(good, **{where: self.lesson(sign + "- | what: " + text)})))
        for text in ("API_KEY=abc", "the key: abc", "a.person@example.com", "call (307) 555-0120", "call 307 555 0120", "at 12 Main Street",
                     "see https://example.com", "//intranet/x", "[more](//example.invalid)", "[more](/a)", "[more][a]", "[a]: b", "//example.invalid/a", "/\\example.invalid",
                     "example.invalid", "www.example.com", "see example.md/a", "a.md.example", "HTTPS:example", "mailto:a", "tel:911", "<a href=x>", "<b", "&#47;",
                     "&sol;", "%2F%2Fexample", "10.0.0.12", "Zx81kQ02mN55pL77vB13", "code 123456", "l\u043egin",
                     "call 555-0100", "call +44 20 7946 0958", "at 2001:db8::1", "at ::1", "at 2001:db8:0:0:0:0:0:1", "card 4242 4242 4242 4242",
                     "number 000-00-0000", "12 Example Blvd", "12 example parkway", "12 Example Place", "12 Old Example Circle", "the api key is abc123",
                     "example[.]invalid", "example (dot) invalid", "www example invalid", "s i g n i n", "p-a-y-d-a-y", "a\u2028b", "a\rb", "a\x0bb"):
            with self.subTest(text):
                why = limits.lesson_refusal(dict(good, **{path: self.lesson("+- | what: " + text)}))
                self.assertIn("may hold something private", why)
                self.assertNotIn(text, why)
                for around in (self.lesson(" - | what: " + text, "+" + fine), self.lesson("+" + fine).replace(" @@\n", " @@ what: %s\n" % text)):
                    self.assertIn("may hold something private", limits.lesson_refusal(dict(good, **{path: around})))

    def test_a_lesson_with_ordinary_numbers_and_words_is_not_held_back(self):
        path = "metrics/lessons/2026-12-30-605-edge.md"
        for text in ("on 2026-12-29 and 2026-12-30 at 16:41:11 it took 24.02 s, 14.9 s and 3 s", "PR 605, lines 62-68 of 119", "from 2026-12-29 to 2026-12-30",
                     "3 tabs close in one place", "the key was missing", "a circle of 3 repeats in a square box", "2 of 10 were a b c"):
            with self.subTest(text):
                self.assertIsNone(limits.lesson_refusal({path: self.lesson("+- 2026-12-30 | what: " + text)}))

    def test_a_lesson_that_is_not_a_plain_file_is_refused(self):
        path = "metrics/lessons/2026-12-30-605-edge.md"
        for head in ("new file mode 120000\nindex 0000000..1234567", "index 0000000..1234567 120000", "new file mode 160000\nindex 0..1",
                     "old mode 100644\nnew mode 100755\nindex 1..2", "deleted file mode 120000\nindex 1..0"):
            with self.subTest(head):
                self.assertIn("not a plain text file", limits.lesson_refusal({path: self.lesson("+words", head=head)}))
        self.assertIsNone(limits.lesson_refusal({path: self.lesson("+words", head="index 1..2 100644")}))
        self.assertIn("not a plain text file", limits.lesson_refusal({path: "diff --git a/x b/x\nnew file mode 100644\nindex 0..1\n"}))

    def test_descriptions_get_every_word_that_titles_and_lines_get(self):
        for area, lines in {"sign-in": ["Keep people logged in", "How people sign in", "An OTP by text", "the login page"],
                            "payments": ["Tipping", "Moves a payment", "The wallet", "Billing"],
                            "the ID check": ["After the ID check", "KYC", "needsBackgroundCheck"],
                            "safety features": ["Opens a dispute", "isBlocked", "Report this job"]}.items():
            for line in lines:
                with self.subTest(line):
                    self.assertIn("touches %s (a line in job #7)" % area, limits.text_refusal({"job #7": "Fine.\n- %s." % line}))

    def test_our_own_footer_is_not_a_description(self):
        plain = '<!-- claude-projects-attribution: {"github_login":"SkyyPlayz"} -->\n[thread](https://claude.ai/code/project/chan_1?thread=c)' \
                "\nA poster can add photos.\nhttps://claude.ai/code/session_01ab"
        self.assertIsNone(limits.text_refusal({"its description": plain, "job #7": None}))
        self.assertIn("sign-in", limits.text_refusal({"its description": "<!-- changes the login page -->"}))

    def test_an_odd_line_break_hides_nothing(self):
        for odd in "\r\x0b\x0c\x85\u2028":
            with self.subTest(repr(odd)):
                self.assertIn("touches payments", limits.code_refusal({"a.ts": "+one%srefundPoster()" % odd}))

    def test_changed_lines_name_their_area(self):
        for area, lines in {"the ID check": ['"id_not_verified",', "await isIdVerified(person)", "services.identity.openPage()", "needsBackgroundCheck(kind)"],
                            "payments": ["services.payments.hold(cents)", "import Stripe from 'stripe'", "refundPoster()"],
                            "safety features": ["openDispute(quest)", 'return refuse("blocked");', "emergencyContact", "const safetyCheck = 1;",
                                                # posting's own block rules, as they are written in checks.ts and visibility.ts
                                                "blocking: { none: { blockedId: posterId } },", "blockedBy: { none: { blockerId: posterId } },",
                                                "const isBlocked = await", 'OR (b."blockerId" = ${me})', 'b."blockedId" = q."posterId"'],
                            "sign-in": ["findPerson(sessionToken)", "password: words(80)", 'who: "anyone",', "who: 'anyone',"]}.items():
            for line in lines:
                for sign in "+-":
                    with self.subTest(sign + line):
                        self.assertIn("touches %s (a changed line in a.ts)" % area, limits.code_refusal({"a.ts": sign + line}))


class MoneyTests(unittest.TestCase):
    """The real request code runs here. Only the network is fake."""

    def left(self, key, credit):
        def network(request, timeout):
            answer = key if request.full_url.endswith("/key") else credit
            if isinstance(answer, int):
                body = io.BytesIO(b'{"error": {"message": "Only management keys can do this"}}')
                raise urllib.error.HTTPError(request.full_url, answer, "", {}, body)
            return io.BytesIO(json.dumps({"data": answer}).encode())
        with mock.patch.object(tool.openrouter, "api_key", lambda: "test"), \
                mock.patch.object(tool.openrouter.urllib.request, "urlopen", network):
            return tool.money_left()

    def test_the_smallest_known_limit_counts(self):
        key = {"limit_remaining": 9, "budgets": [{"remaining_usd": 7}, {"remaining_usd": None}]}
        open_key = {"limit_remaining": None}
        credit = {"total_credits": 50, "total_usage": 48}
        self.assertEqual(self.left(key, credit), 2)
        self.assertEqual(self.left(open_key, credit), 2)
        self.assertEqual(self.left(dict(key, limit_remaining=0), credit), 0)
        # An organization's key may not read the credit.
        self.assertEqual(self.left(key, 403), 7)
        self.assertEqual(self.left(open_key, 403), float("inf"))

    def test_a_bad_key_or_a_broken_answer_stops_the_review(self):
        with self.assertRaisesRegex(tool.openrouter.Refused, "HTTP 401.*Only management keys can do this"):
            self.left(401, 403)
        with self.assertRaisesRegex(tool.openrouter.Refused, "HTTP 500"):
            self.left({"limit_remaining": 9}, 500)


class BoxTests(unittest.TestCase):
    def test_no_box_means_no_review(self):
        with mock.patch.object(sandbox.os, "geteuid", lambda: 1000), self.assertRaises(sandbox.SandboxError):
            sandbox.Sandbox("url", "head", "base")
        with mock.patch.object(sandbox.shutil, "which", lambda _: None), self.assertRaises(sandbox.SandboxError):
            sandbox.Sandbox("url", "head", "base")

    def open_box(self, seen):
        """Start a box whose first command reports this user and these top folders."""
        folder = tempfile.mkdtemp()
        self.addCleanup(sandbox.shutil.rmtree, folder, ignore_errors=True)
        with mock.patch.object(sandbox.tempfile, "mkdtemp", lambda **_: folder), mock.patch.object(sandbox.os, "geteuid", lambda: 0), \
                mock.patch.object(sandbox.shutil, "which", lambda n: "/usr/bin/" + n), \
                mock.patch.multiple(sandbox.Sandbox, _checkout=lambda *_: None, _give_away=lambda *_: None,
                                    run=lambda *_: (0, seen)):
            sandbox.Sandbox("url", "head", "base").close()

    def test_a_box_that_shows_more_than_it_should_is_refused(self):
        folders = "bin dev etc lib lib64 proc sbin tmp usr"
        self.open_box("65534\n" + folders)
        for seen in ("0\n" + folders, "65534\n%s home" % folders, "65534\n%s mnt" % folders,
                     "65534\n%s\nonline" % folders, ""):
            with self.subTest(seen), self.assertRaises(sandbox.SandboxError):
                self.open_box(seen)

    def wait(self, command, timeout, written=0):
        """Wait for a real command, on a disk that has lost this many bytes since the review began."""
        box = sandbox.Sandbox.__new__(sandbox.Sandbox)
        box.dir, box.free = "/", 100 << 30
        proc = subprocess.Popen(["bash", "-c", command], start_new_session=True)
        disk = mock.Mock(free=box.free - written)
        try:
            with mock.patch.object(sandbox.shutil, "disk_usage", lambda _: disk):
                return box._wait(proc, timeout)
        finally:
            self.assertIsNotNone(proc.poll())  # nothing is left running

    def test_time_and_disk_limits_end_a_command(self):
        self.assertEqual(self.wait("exit 3", 20, written=sandbox.DISK_LIMIT), 3)
        self.assertEqual(self.wait("sleep 30", 0.1), 124)
        for command in ("sleep 30", "true"):
            with self.assertRaisesRegex(sandbox.SandboxError, "filled the disk"):
                self.wait(command, 20, written=sandbox.DISK_LIMIT + 1)

    def git_box(self, before, after):
        """A box that is only a real git checkout, and its two versions. No root or lock is needed for this part."""
        box = sandbox.Sandbox.__new__(sandbox.Sandbox)
        box.repo = tempfile.mkdtemp()
        self.addCleanup(sandbox.shutil.rmtree, box.repo)
        box._git("init", "-q")
        versions = []
        for files in (before, after):
            for name, text in files.items():
                path = os.path.join(box.repo, name)
                os.makedirs(os.path.dirname(path), exist_ok=True)
                with open(path, "wb") as fh:
                    fh.write(text if isinstance(text, bytes) else text.encode())
            box._git("add", "-A")
            box._git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x")
            versions.append(box._git("rev-parse", "HEAD").strip())
        return box, versions

    def test_every_changed_file_must_be_read_whatever_its_name(self):
        names = ["tools/evil.py", "zz b/tools/evil.py", 'a "quote".py', "back\\slash.py", "tab\there.py", "line\nbreak.py",
                 "return\rname.py", "é.py", ":(exclude)x.py", "*.py"]
        box, versions = self.git_box({"old.py": "old"}, {name: "text of %r\n" % name for name in names})
        box.diffs, _ = box.changes(*versions)
        self.assertEqual(sorted(box.diffs), sorted(names))
        for name in names:
            self.assertIn("+text of %r" % name, box.diffs[name])
            self.assertEqual(box.diffs[name].count("diff --git"), 1)
        work = tool.Review(box, KIMI, 1, 1, ["critic"], 1)
        work.commands.append(("true", 0))
        for name in names:
            self.assertIn("Not taken", work.submit("critic", "pass", "ok", "", []))
            self.assertIn("+text of %r" % name, work.read_diff(name, 1))
        self.assertIn("Taken", work.submit("critic", "pass", "ok", "", []))

    def test_a_real_lesson_change_is_screened_as_git_writes_it(self):
        fine, path = "- 2026-12-30 | what: a tab jumped | why: a guess | root cause: no test | role: builder\n", "metrics/lessons/2026-12-30-605-edge.md"
        for before, after, why in ((fine, fine.replace("a guess", "no guess"), None), (fine, fine + "login requires 6 digits\n", "touches sign-in"),
                                   (fine + "pay must be positive\n", fine, "touches payments"),
                                   (fine, fine + "API_KEY=abc\n", "may hold something private"),
                                   ("Ask a.person@example.com\n" + fine, "Ask a.person@example.com\n" + fine.replace("a guess", "no guess"),
                                    "may hold something private")):
            box, versions = self.git_box({path: before}, {path: after, "metrics/lessons/2026-12-30-606-fine.md": fine})
            with self.subTest(after):
                diffs = box.changes(*versions)[0]
                if why:
                    with self.assertRaisesRegex(tool.Stopped, why):
                        tool.check_allowed(diffs, ["Change"], {}, diffs)
                else:
                    tool.check_allowed(diffs, ["Change"], {}, diffs)
        for before, after, why in ((fine, "call 307 555 0120", "may hold something private"), (fine[:-1], fine, None)):
            box, versions = self.git_box({path: before}, {path: after})
            with self.subTest(before=before, after=after):
                why_not = limits.lesson_refusal(box.changes(*versions)[0])
                self.assertIn(why, why_not) if why else self.assertIsNone(why_not)
        box, versions = self.git_box({path: fine}, {"metrics/lessons/2026-12-30-606-fine.md": fine})
        os.symlink("edge.md", os.path.join(box.repo, "metrics/lessons/2026-12-30-607-link.md"))
        box._git("add", "-A")
        box._git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "link")
        diffs = box.changes(versions[1], "HEAD")[0]
        with self.assertRaisesRegex(tool.Stopped, "not a plain text file"):
            tool.check_allowed(diffs, ["Change"], {}, diffs)

    def real_box(self, before, after):
        """A box made the way a review makes it, from another repo, without the lock around its commands."""
        source, versions = self.git_box(before, after)
        box = sandbox.Sandbox.__new__(sandbox.Sandbox)
        box.dir = tempfile.mkdtemp()
        self.addCleanup(sandbox.shutil.rmtree, box.dir)
        box.repo = os.path.join(box.dir, "repo")
        box._checkout(source.repo, versions[1], versions[0])

        def run(command, *_, **__):
            done = subprocess.run(["bash", "-c", command], cwd=box.repo, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            return done.returncode, done.stdout.decode("utf-8", "replace")
        box.run = run
        return box, versions

    def test_a_changed_lesson_with_a_fault_stops_the_review_even_when_the_diff_does_not_show_it(self):
        fine, path = b"- 2026-12-30 | what: a tab jumped | why: a guess | root cause: no test | role: builder\n", "metrics/lessons/2026-12-30-605-edge.md"
        no_end, not_text = "has no new line at its end", "holds a byte that is not text, on line %d,"
        def edit(text):
            return text.replace(b"a guess", b"no guess", 1)
        far, bad = fine * 8, fine * 7 + b"a \xff byte\n"  # git shows three lines around a change, so not the last one here
        cases = [(fine, fine[:-1], no_end), (b"", fine[:-1], no_end), (fine[:-1], edit(fine[:-1]), no_end),
                 (far[:-1], edit(far[:-1]), no_end), (bad, edit(bad), not_text % 8), (fine, edit(fine) + b"\xff\n", not_text % 2),
                 (fine[:-1], fine, None), (far[:-1], edit(far), None), (bad, edit(far), None), (fine, b"", None)]
        for place in (path, "LESSONS.md"):
            for before, after, why in cases:
                with self.subTest(place, before=before, after=after):
                    if why:
                        with self.assertRaisesRegex(sandbox.SandboxError, "%s.* %s.*Nothing was sent" % (re.escape(place), why)):
                            self.real_box({place: before}, {place: after})
                    else:
                        self.assertEqual(list(self.real_box({place: before}, {place: after})[0].diffs), [place])
        # A fault in a lesson that this change leaves alone, or takes out, or in a file that is no lesson, is not this change's.
        self.real_box({"LESSONS.md": bad[:-1], "app.py": "one\n"}, {"app.py": b"two \xff"})
        source, (old, _) = self.git_box({path: bad[:-1], "app.py": "one\n"}, {"app.py": "two\n"})
        source._git("rm", "-q", path)
        source._git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x")
        box = sandbox.Sandbox.__new__(sandbox.Sandbox)
        box.dir = tempfile.mkdtemp()
        self.addCleanup(sandbox.shutil.rmtree, box.dir)
        box.repo = os.path.join(box.dir, "repo")
        box._checkout(source.repo, source._git("rev-parse", "HEAD").strip(), old)
        self.assertEqual(sorted(box.diffs), ["app.py", path])

    PRIVATE_WORDS = "zebra.person@example.invalid"

    def test_no_message_can_carry_a_lesson_however_it_is_asked_for(self):
        fine = "- 2026-12-30 | what: a tab jumped | why: a guess\n"
        bad = "- 2026-12-30 | what: ask %s about a login | why: a guess\nloose %s\n" % (self.PRIVATE_WORDS, self.PRIVATE_WORDS)
        old = {"LESSONS.md": bad, "metrics/lessons/2026-12-29-600-edge.md": bad, "metrics/other.json": "{}\n", "app.py": "one\n"}
        box, versions = self.real_box(old, {"app.py": "two\n", "metrics/lessons/2026-12-30-605-new.md": fine})
        os.symlink("LESSONS.md", os.path.join(box.repo, "alias.txt"))
        # Setup runs the change's own scripts, and what they print goes into the first message.
        setup = box.run("cat LESSONS.md metrics/lessons/*; grep -rhoa zebra . ; echo set up")[1]
        lesson = "metrics/lessons/2026-12-29-600-edge.md"
        ways = ["cat LESSONS.md " + lesson, "grep -rn zebra .", "grep -rhoaE 'zebra.{0,9}' .", "cut -c30-60 LESSONS.md", "tail -c 20 " + lesson,
                "tr '|' '\\n' < LESSONS.md", "base64 LESSONS.md", "cat LESSONS.md > copy.txt; cat copy.txt", "git log -p --all --reflog",
                "git show review-base:LESSONS.md", "git show HEAD~1:" + lesson, "git diff review-base HEAD", "git show " + versions[0],
                "git grep zebra $(git rev-list --all)", "git fsck --lost-found; cat .git/lost-found/other/*",
                "git cat-file --batch-all-objects --batch", "find '%s' -name '*edge.md' -exec cat {} +" % box.dir]
        reads = [call("read_file", path=path, first=1, last=99) for path in ("LESSONS.md", lesson, "alias.txt", "copy.txt", "app.py")]
        diffs = [call("read_diff", path=path, page=1) for path in box.diffs]
        model = Model([call("run", command=way) for way in ways], reads, diffs, [verdict("critic")])
        work = tool.Review(box, KIMI, 1, 1, ["critic"], 1.0, call=model, clock=lambda: 0)
        work.talk(tool.opening_message({"title": "Change", "body": ""}, [], box, setup, "critic"))
        self.assertEqual(work.results["critic"]["verdict"], "pass")
        sent = json.dumps(model.sent)
        for words in ("example.invalid", "about a login", "loose "):
            self.assertNotIn(words, sent)
        for words in ("set up", "a tab jumped", "+two", "-one"):  # the change itself is still shown
            self.assertIn(words, sent)
        self.assertEqual(box.run("git show review-base:app.py; cat app.py metrics/other.json; git status --short -uno; git log --format=%P | wc -l"),
                         (0, "one\ntwo\n{}\n2\n"))

    def test_a_change_to_only_lessons_still_gets_a_box(self):
        path = "metrics/lessons/2026-12-30-605-new.md"
        box, _ = self.real_box({"app.py": "one\n"}, {path: "- 2026-12-30 | what: a tab jumped | why: a guess\n"})
        self.assertEqual(list(box.diffs), [path])
        self.assertEqual(box.run("ls; git diff review-base HEAD"), (0, "app.py\n"))

    def test_no_box_opens_when_a_lesson_could_be_behind_a_link(self):
        for place in ("LESSONS.md", "metrics", "metrics/lessons", "metrics/lessons/2026-12-29-600-edge.md"):
            with self.subTest(place):
                source, versions = self.git_box({"notes/words.md": "private\n"}, {"app.py": "one\n"})
                full = os.path.join(source.repo, place)
                os.makedirs(os.path.dirname(full), exist_ok=True)
                os.symlink(os.path.join(source.repo, "notes"), full)
                source._git("add", "-A")
                source._git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "link")
                box = sandbox.Sandbox.__new__(sandbox.Sandbox)
                box.dir = tempfile.mkdtemp()
                self.addCleanup(sandbox.shutil.rmtree, box.dir)
                box.repo = os.path.join(box.dir, "repo")
                with self.assertRaisesRegex(sandbox.SandboxError, "is a link"):
                    box._checkout(source.repo, source._git("rev-parse", "HEAD").strip(), versions[1])

    def test_a_submodule_in_a_lesson_place_stops_with_our_own_words(self):
        cases = [(place, "added") for place in ("LESSONS.md", "metrics", "metrics/lessons", "metrics/lessons/more")]
        for place, when in cases + [("metrics/lessons", "already there"), ("metrics/lessons", "taken out")]:
            with self.subTest(place, when=when):
                source, (plain, _) = self.git_box({"app.py": "one\n"}, {"app.py": "two\n"})

                def commit():
                    source._git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x")
                    return source._git("rev-parse", "HEAD").strip()
                source._git("update-index", "--add", "--cacheinfo", "160000,%s,%s" % (plain, place))
                base, head = plain, commit()
                if when != "added":
                    source._git("rm", "-q", "--cached", place if when == "taken out" else "app.py")
                    base, head = head, commit()
                box = sandbox.Sandbox.__new__(sandbox.Sandbox)
                box.dir = tempfile.mkdtemp()
                self.addCleanup(sandbox.shutil.rmtree, box.dir)
                box.repo = os.path.join(box.dir, "repo")
                with self.assertRaisesRegex(sandbox.SandboxError, "submodule") as stop:
                    box._checkout(source.repo, head, base)
                self.assertNotIn("failed", str(stop.exception))

    def test_a_lesson_left_in_the_finished_box_stops_the_review(self):
        real = sandbox.Sandbox._git

        def forgetful(box, *args):
            return "" if args[0] == "rm" else real(box, *args)
        for old in ({"LESSONS.md": "words\n"}, {"metrics/lessons/2026-12-29-600-edge.md": "words\n"}):
            with self.subTest(old), mock.patch.object(sandbox.Sandbox, "_git", forgetful):
                with self.assertRaisesRegex(sandbox.SandboxError, "could not be left out"):
                    self.real_box(dict(old, **{"app.py": "one\n"}), {"app.py": "two\n"})

    def test_characters_a_reader_would_not_see_are_shown(self):
        for code in (0, 0x0d, 0x1b, 0x7f, 0xa0, 0xad, 0x34f, 0x2800, 0x3000, 0x61c, 0x180e, 0x200b, 0x200d, 0x2028, 0x202e, 0x2066, 0x3164, 0xfe0f, 0xfeff,
                     0xdcff, 0xe000, 0xe0041, 0xe0101):
            self.assertEqual(tool.redact("a%sb" % chr(code)), "a<U+%04X>b" % code)
        plain = "tab\t, line\r\n, caf\u00e9, \u65e5\u672c, \U0001f600"
        self.assertEqual(tool.redact(plain), plain)

    def test_a_lock_file_is_shown_package_by_package(self):
        def lock(**packages):
            return json.dumps({"lockfileVersion": 3, "packages": packages})
        same = {"version": "1.0.0", "integrity": "a"}
        old = lock(same=same, up=same, gone=same, swapped=same)
        new = lock(same=same, up=dict(same, version="2.0.0"), swapped=dict(same, integrity="b"),
                   fresh=dict(same, hasInstallScript=True))
        box, versions = self.git_box({"package-lock.json": old, "x/package-lock.json": "{}"},
                                     {"package-lock.json": new, "x/package-lock.json": "not json"})
        diffs = box.changes(*versions)[0]
        self.assertEqual(diffs["package-lock.json"].splitlines()[1:], [
            '+ "fresh" "1.0.0", runs an install script', '- "gone" "1.0.0"', '~ "swapped", "integrity" was "a", now "b"',
            '~ "up", "version" was "1.0.0", now "2.0.0"'])
        self.assertIn("+not json", diffs["x/package-lock.json"])
        self.assertIn('+ "fresh"', sandbox.lock_changes("", new))  # a new lock file
        self.assertIn('- "same"', sandbox.lock_changes(new, ""))  # a removed one
        self.assertIsNone(sandbox.lock_changes(old, old + "\n"))  # nothing to list, so the raw change is shown
        self.assertIn('"lockfileVersion" was 3, now 2', sandbox.lock_changes(old, old.replace("3", "2")))
        self.assertIsNone(sandbox.lock_changes(old, "[" * 100_000))

    def test_a_lock_file_cannot_hide_where_a_package_comes_from_or_add_lines(self):
        def added(path, **package):
            return sandbox.lock_changes("", json.dumps({"packages": {path: package}})).splitlines()[1:]
        npm = sandbox.NPM
        self.assertEqual(added("node_modules/@a/b", version="1", resolved=npm + "@a/b/-/b-1.tgz"),
                         ['+ "node_modules/@a/b" "1"'])
        for source in (npm + "evil/-/evil-1.tgz", "https://example.com/b.tgz"):
            self.assertEqual(added("node_modules/b", version="1", resolved=source),
                             ['+ "node_modules/b" "1", from "%s"' % source])
        self.assertEqual(added("a\n- all", version="1\nNothing else changed."),
                         ['+ "a\\n- all" "1\\nNothing else changed."'])

    def test_a_change_cannot_mark_its_own_files_as_binary(self):
        box, versions = self.git_box({"a.py": "one\n"}, {"a.py": "two\n", ".gitattributes": "*.py -diff\n"})
        self.assertIn("+two", box.changes(*versions)[0]["a.py"])

    def test_a_change_cannot_run_a_filter_from_this_machines_git_settings(self):
        origin, (base, head) = self.git_box({"a.py": "one\n"}, {"a.py": "two\n", ".gitattributes": "*.py filter=mark\n"})
        folder = tempfile.mkdtemp()
        self.addCleanup(sandbox.shutil.rmtree, folder)
        ran, settings = os.path.join(folder, "ran"), os.path.join(folder, "gitconfig")
        with open(settings, "w", encoding="utf-8") as fh:
            fh.write('[filter "mark"]\n\tsmudge = "touch %s; cat"\n\tclean = "touch %s; cat"\n' % (ran, ran))
        env = {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "filter.mark.process", "GIT_CONFIG_VALUE_0": "touch " + ran}
        for extra in ({}, env):
            box = sandbox.Sandbox.__new__(sandbox.Sandbox)
            box.repo = tempfile.mkdtemp(dir=folder)
            os.rmdir(box.repo)
            with mock.patch.dict(os.environ, dict(extra, GIT_CONFIG_GLOBAL=settings)):
                box._checkout(origin.repo, head, base)
            self.assertFalse(os.path.exists(ran))
            with open(os.path.join(box.repo, "a.py"), encoding="utf-8") as fh:
                self.assertEqual(fh.read(), "two\n")
            self.assertIn("+two", box.diffs["a.py"])

    def test_code_with_odd_bytes_is_shown_and_only_real_pictures_are_not(self):
        code = b"console.log(1)\n//\0\xff\xe2\x80\xae\nconsole.log('hidden')\n"
        box, versions = self.git_box({"a.js": "console.log(1)\n", "old.png": b"\x89PNG\r\n\x1a\n\0"}, {
            "a.js": code, "fake.png": code, "gif.js": b"GIF89a=1;\0\nrun()\n", "a.sh": b"\xff\xd8\xff\nrun\n", "SKILL.md": b"\x89PNG\r\n\x1a\nrun\n", "new.png": b"\x89PNG\r\n\x1a\n\0\0"})
        os.remove(os.path.join(box.repo, "old.png"))
        box._git("add", "-A")
        box._git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x")
        box.diffs = box.changes(versions[0], "HEAD")[0]
        work = tool.Review(box, KIMI, 1, 1, ["critic"], 1)
        for name in ("a.js", "fake.png"):
            shown = tool.redact(work.read_diff(name, 1))
            self.assertIn("+//<U+0000><U+DCFF><U+202E>\n+console.log('hidden')", shown)
        for name in ("gif.js", "a.sh", "SKILL.md"):
            self.assertIn("+run", box.diffs[name])
        self.assertIn("font of 10 bytes", box.diffs["new.png"])
        self.assertIn("font of 9 bytes", box.diffs["old.png"])

    def test_packages_come_only_from_the_public_registry(self):
        npm = {"resolved": "https://registry.npmjs.org/x/-/x-1.0.0.tgz"}
        good = {"": {}, "app": {}, "node_modules/app": {"link": True, "resolved": "app"}, "node_modules/x": npm,
                "node_modules/x/node_modules/y": {"inBundle": True}}
        with open(os.path.join(os.path.dirname(os.path.dirname(HERE)), "package-lock.json"), encoding="utf-8") as fh:
            real = json.load(fh)["packages"]
        bad = [{"resolved": "https://codeload.github.com/someone/private/tar.gz/main"}, {"resolved": "git+ssh://x/y.git"},
               {"resolved": "https://registry.npmjs.org.example.com/x.tgz"}, {"link": True, "resolved": "https://x/y"}, {}]
        for packages, extra, safe in [(good, None, True), (real, None, True), ({}, None, False), (good, ".npmrc", False),
                                      (good, "npm-shrinkwrap.json", False)] + [
                                          (dict(good, **{"node_modules/z": b}), None, False) for b in bad] + [
                                              (dict(good, vendor=bad[0]), None, False)]:
            with self.subTest(extra or packages.get("node_modules/z")), tempfile.TemporaryDirectory() as repo:
                for name in filter(None, ["package-lock.json", extra]):
                    with open(os.path.join(repo, name), "w", encoding="utf-8") as fh:
                        json.dump({"packages": packages}, fh)
                if safe:
                    sandbox.check_packages(repo)
                else:
                    with self.assertRaises(sandbox.SandboxError):
                        sandbox.check_packages(repo)

    def test_a_broken_or_linked_lock_file_is_refused(self):
        for text in ("", "[]", "{}", "[" * 100_000, '{"packages": {"x": 1}}', None):
            with self.subTest((text or "link")[:9]), tempfile.TemporaryDirectory() as repo:
                path = os.path.join(repo, "package-lock.json")
                if text is None:
                    os.symlink("/etc/passwd", path)
                else:
                    with open(path, "w", encoding="utf-8") as fh:
                        fh.write(text)
                with self.assertRaises(sandbox.SandboxError):
                    sandbox.check_packages(repo)

    def test_a_model_cannot_ask_for_the_internet(self):
        box = FakeBox()
        work = tool.Review(box, KIMI, 1, 1, ["critic"], 1)
        self.assertIn("could not be read", work.handle(call("run", command="curl x", online=True)))
        self.assertEqual(work.commands, [])

    def test_commands_get_no_keys(self):
        with mock.patch.dict(os.environ, {"OPENROUTER_API_KEY": "k", "GH_TOKEN": "t"}):
            self.assertFalse({"OPENROUTER_API_KEY", "GH_TOKEN"} & set(sandbox.clean_env("/home")))


if __name__ == "__main__":
    unittest.main()

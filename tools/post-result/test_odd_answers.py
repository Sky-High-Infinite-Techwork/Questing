"""Offline tests that an odd answer from GitHub never turns a no into a yes. Run: python3 tools/post-result/test_odd_answers.py

Each case starts where the tool must say no. Then every part of every answer it reads is taken out, or changed to a wrong
kind, one at a time. The tool must still say no, and in one plain line."""
import argparse
import copy
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_network as n  # noqa: E402
import test_wake as w  # noqa: E402

t, pr = n.t, n.pr
GONE = object()
KINDS = [GONE, None, "x", {}, [], 7, True]


def spots(value, path=()):
    """Where every part of an answer is, the whole answer first."""
    yield path
    inside = value.items() if isinstance(value, dict) else enumerate(value) if isinstance(value, list) else ()
    for key, part in inside:
        yield from spots(part, path + (key,))


def at(value, path):
    for key in path:
        value = value[key]
    return value


def changed(value, path, new):
    if not path:
        return new
    value = copy.deepcopy(value)
    if new is GONE:
        del at(value, path[:-1])[path[-1]]
    else:
        at(value, path[:-1])[path[-1]] = new
    return value


def odd_ones(answer):
    """(path, new value) for each way to spoil one part. A shorter list or another text would be a real answer."""
    for path in spots(answer):
        old = at(answer, path)
        for new in KINDS:
            if new is GONE:
                if path and isinstance(path[-1], str):
                    yield path, new
            elif path[-2:-1] == ("labels",) and new == "x":
                continue  # GitHub may also give a label as only its name
            elif old is not None and type(new) is not type(old):
                yield path, new


class Spoiled:
    """The fake GitHub, with one part of one answer spoiled. It notes every answer that it gives."""

    def __init__(self, fake, which=None, path=(), new=None):
        self.fake, self.which, self.path, self.new, self.seen = fake, which, path, new, {}

    def __getattr__(self, name):
        return getattr(self.fake, name)

    def __call__(self, method, path, token, body=None):
        answer = self.fake(method, path, token, body)
        key = (method, path)
        if self.which is None:
            self.seen.setdefault(key, copy.deepcopy(answer))
        return changed(answer, self.path, self.new) if key == self.which else answer


class OddAnswerTests(n.Base):
    def always_no(self, make, go, said_yes, at_least):
        """go must say no on the fake from make, and for every spoiled answer too."""
        plain = Spoiled(make())
        code, _, err = go(plain)
        self.assertFalse(said_yes(plain, code), "this case must start as a no")
        yes, tries = [], 0
        for key, answer in plain.seen.items():
            for path, new in odd_ones(answer):
                tries += 1
                fake = Spoiled(make(), key, path, new)
                with self.subTest(answer=key, part=path, now="gone" if new is GONE else new):
                    self.assertFalse(said_yes(fake, go(fake)[0]))
        self.assertGreater(tries, at_least)  # the case really reads what it is about

    def lease_says_no(self, at_least=100, **fake):
        self.always_no(lambda: n.GitHub(**copy.deepcopy(fake)), self.lease, lambda f, code: code == 0 or f.posted, at_least)

    def test_no_lease_for_a_builder(self):
        self.git_works()
        self.lease_says_no(issues={1: {"number": 1, "body": "", "labels": [{"name": "claimed:dot"}], "state": "open"}},
                           issue_comments={1: [n.comment(3, "[claim]\nBuilder seat: dot\nBuilder provider: gpt\n"
                                                            "Builder model: gpt-6")]})

    def test_no_lease_when_the_places_are_taken(self):
        self.git_works()
        self.lease_says_no(files=n.RISKY, comments=[t.lease_comment(5, "critic", t.HEAD, "grok", "grok"),
                                                    t.lease_comment(6, "critic", t.HEAD, "brother", "human")])

    def test_no_lease_after_a_fail(self):
        self.git_works()
        self.lease_says_no(comments=[t.result_comment(5, "critic", t.HEAD, "grok", "grok", "fail")])

    def test_no_lease_during_a_pause(self):
        self.git_works()
        self.lease_says_no(at_least=5, paused_issues=[9])

    def test_no_line_when_it_is_not_needed(self):
        self.git_answers(n.BAD)
        self.lease_says_no(files=n.RISKY, comments=[
            n.ask(1), t.lease_comment(5, "critic", t.HEAD, "grok", "grok"),
            t.lease_comment(6, "critic", t.HEAD, "brother", "human")])
        self.lease_says_no(at_least=5, comments=[n.ask(1)], paused_issues=[9])

    def gate_says_no(self, *more, **fake):
        passes = [t.result_comment(5 + i, role, t.HEAD, "grok", "grok", "pass")
                  for i, role in enumerate(("critic", "shield", "probe"))]
        make = lambda: n.GitHub(comments=copy.deepcopy(passes + list(more)), **copy.deepcopy(fake))  # noqa: E731
        self.always_no(make, lambda f: self.run_tool(f, "gate", "--pr", "24"), lambda f, code: code == 0, 100)

    def test_the_gate_is_ready_when_nothing_is_wrong(self):
        passes = [t.result_comment(5 + i, role, t.HEAD, "grok", "grok", "pass")
                  for i, role in enumerate(("critic", "shield", "probe"))]
        self.assertEqual(self.run_tool(n.GitHub(comments=passes), "gate", "--pr", "24")[0], 0)

    def test_the_gate_stays_shut_after_a_fail(self):
        self.gate_says_no(t.result_comment(20, "critic", t.HEAD, "ranger", "grok", "fail"))

    def test_the_gate_stays_shut_for_risky_work(self):
        self.gate_says_no(files=n.RISKY)
        self.gate_says_no(issues={1: {"number": 1, "body": "", "labels": [{"name": "risky"}], "state": "open"}})

    def test_the_gate_stays_shut_during_a_pause(self):
        self.gate_says_no(paused_issues=[9])

    def test_the_gate_stays_shut_for_a_speed_fix_without_proof(self):
        self.gate_says_no(labels=["speed-fix"])
        self.gate_says_no(body=t.BODY + "\n\nFixes #1", issues={
            1: {"number": 1, "body": "", "labels": [{"name": "speed-fix"}], "state": "open"}})

    def test_the_gate_stays_shut_without_the_phones(self):
        self.gate_says_no(files=["app/x.ts"])

    def send_says_no(self, at_least=100, **board):
        def go(fake):
            return w.send(fake) + ("",)
        self.always_no(lambda: w.Board(**copy.deepcopy(board)), go, lambda f, code: code == 0 or f.changes, at_least)

    def test_no_ask_that_may_not_go_out(self):
        self.send_says_no(at_least=50, paused=(9,))
        self.send_says_no(at_least=50, draft=True)
        self.send_says_no(at_least=50, base="section/x")
        self.send_says_no(**w.DOT_BUILT)
        self.send_says_no(comments=[w.ask()], labels=["wake:dot"])

    def test_no_ask_before_the_checks_are_green(self):
        lint = {"name": "lint", "status": "in_progress", "conclusion": None}
        self.send_says_no(checks=w.GREEN + [lint])
        self.send_says_no(checks=w.GREEN + [dict(lint, status="completed", conclusion="failure")])


class ReaderTests(n.Base):
    """The readers that other tools use too. Each one refuses an odd answer by itself, without another check behind it."""
    PULL = {"head": {"sha": t.HEAD}, "base": {"ref": "main"}, "state": "open", "merged": False, "body": None, "labels": []}

    def refuses(self, answers, read):
        for answer in answers:
            with self.subTest(answer=answer):
                self.put(api=lambda *_: copy.deepcopy(answer))
                with mock.patch.object(n.wake.pr, "api", pr.api), self.assertRaises((pr.Refused, n.wake.pr.Refused)):
                    read()

    def test_a_pull_request(self):
        self.put(api=lambda *_: self.PULL)
        self.assertEqual(pr.get_pull("a/b", 24, "t"), self.PULL)
        self.refuses([None, [], {}] + [changed(self.PULL, path, new) for path, new in odd_ones(self.PULL)
                                       if path != ("head",) or new is not GONE]
                     + [dict(self.PULL, base={"ref": ""}), dict(self.PULL, state="gone"), dict(self.PULL, head={"sha": "abc"})],
                     lambda: pr.get_pull("a/b", 24, "t"))

    def test_plain_and_counted_lists(self):
        self.refuses([None, {}, "x", [7], [{}, None]], lambda: pr.plain_list("/x?", "things", "t"))
        self.refuses([None, [], {}, {"runs": []}, {"runs": None, "total_count": 0}, {"runs": [7], "total_count": 1},
                      {"runs": [], "total_count": True}, {"runs": [{}], "total_count": 2}],
                     lambda: pr.whole_list("/x?a=b", "runs", "t"))

    def test_changed_files(self):
        self.refuses([None, {}, [7], [{}], [{"filename": None}], [{"filename": ""}]], lambda: pr.list_files("a/b", 24, "t"))

    def test_the_labels_of_an_issue(self):
        self.assertEqual(pr.label_names({"labels": [{"name": "Risky"}, "Speed-Fix"]}), {"risky", "speed-fix"})
        for odd in (None, {}, {"labels": None}, {"labels": [{}]}, {"labels": [{"name": None}]}):
            with self.subTest(odd=odd), self.assertRaises(pr.UNREADABLE):
                pr.label_names(odd)

    def test_the_history_of_a_pull_request(self):
        self.refuses([None, {}, "", [{}], [7]], lambda: pr.linked_job_issues_rest("a/b", 24, "t"))

    def test_the_checks_before_an_ask(self):
        a = argparse.Namespace(repo="a/b", sha=t.HEAD)
        odd = [None, [], {}, {"check_runs": None, "total_count": 0}, {"check_runs": [7], "total_count": 1},
               {"check_runs": w.GREEN, "total_count": None}, {"check_runs": w.GREEN, "total_count": 3}]
        self.refuses(odd, lambda: n.wake.unfinished_checks(a, "t"))
        self.refuses(odd, lambda: n.wake.passed(a, "soft-checks", "t"))


if __name__ == "__main__":
    unittest.main()

"""Offline tests for the daily check of main. Run: python3 tools/main-health/test_main_health.py"""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import contextmanager, redirect_stdout
from pathlib import Path
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import main_health as mh  # noqa: E402

REPO = "o/r"
ENV = {"GITHUB_REPOSITORY": REPO, "GITHUB_SHA": "a" * 40, "RUN_URL": "https://example.test/run/1", "GH_TOKEN": "t",
       "TESTS": "success", "AUDIT": "ok", "LICENSES": "ok"}


def lock(**licenses):
    packages = {"": {"workspaces": ["app"]}, "app": {"name": "@questing/app", "version": "0.0.0"},
                "node_modules/@questing/app": {"resolved": "app", "link": True}}
    for name, text in licenses.items():
        packages["node_modules/" + name] = {"version": "1.0.0", "license": text}
    return json.dumps({"packages": packages})


# The lockfile the audit tests ask about: "good", and every package audit() can name.
LOCK = lock(good="MIT", **{"secret-pkg-%s-%d" % (level, n): "MIT" for level in mh.LEVELS for n in range(3)})
IN_LOCK = len(json.loads(LOCK)["packages"]) - 1


@contextmanager
def package_files(package=b"{}", lockfile=LOCK.encode("utf-8")):
    """Run from a temporary repo, leaving out either file when its contents are None."""
    home = os.getcwd()
    with tempfile.TemporaryDirectory() as repo:
        for name, contents in (("package.json", package), ("package-lock.json", lockfile)):
            if contents is not None:
                (Path(repo) / name).write_bytes(contents)
        os.chdir(repo)
        try:
            yield
        finally:
            os.chdir(home)


def audit(critical=0, high=0, moderate=0, low=0, info=0, packages=IN_LOCK, named=None, node=None, **summary):
    """npm's answer about LOCK. Each problem is in the folder with its own name, unless `node` names another folder.
    Its list and its summary agree, unless `named` or `summary` changes one of them."""
    counts = {"critical": critical, "high": high, "moderate": moderate, "low": low, "info": info}
    if named is None:
        named = {"secret-pkg-%s-%d" % (level, n): level for level, number in counts.items() for n in range(number)}
    counts = dict(counts, total=sum(counts.values()))
    counts.update({name[4:]: number for name, number in summary.items()})  # say_high=2 makes the summary say 2 high.
    return json.dumps({"vulnerabilities": {name: {"name": name, "severity": level,
                                                  "nodes": ["node_modules/" + (node or name)]}
                                           for name, level in named.items()},
                       "metadata": {"vulnerabilities": counts, "dependencies": {"total": packages}}})


def control(severity="critical", name="minimist", at=("app/node_modules/minimist",), **changes):
    """npm's answer about the package with the known problem, in the workspace that uses it."""
    answer = json.loads(audit(**dict({severity: 1, "named": {name: severity}, "packages": 4}, **changes)))
    for item in answer["vulnerabilities"].values():
        item["nodes"] = list(at)
    return json.dumps(answer)


def read(text, status=None):
    """What the check makes of this answer about the lockfile below. npm ends with 1 when it names a problem."""
    return mh.audit_result(text, ended(text) if status is None else status, mh.lock_packages(LOCK))


def ended(text):
    try:
        return 1 if json.loads(text)["vulnerabilities"] else 0
    except (ValueError, KeyError, TypeError):
        return 1


def spots(value, path=()):
    """The way to every part of this JSON, at any depth."""
    yield path
    for key in value if isinstance(value, dict) else range(len(value)) if isinstance(value, list) else ():
        yield from spots(value[key], path + (key,))


def with_one_part_wrong(text):
    """This JSON again and again, each time with one part, at any depth, swapped for another kind of value."""
    for path in spots(json.loads(text)):
        for odd in (None, True, -1, 0.5, 7, "", "x", [], ["x"], [None], {}, {"x": True}):
            changed = {"all": json.loads(text)}
            *above, last = ("all",) + path
            part = changed
            for key in above:
                part = part[key]
            if type(part[last]) is not type(odd) or part[last] and not odd:
                part[last] = odd
                yield path, json.dumps(changed["all"])


def with_one_field_twice(text):
    """This JSON again and again, each time with one field, at any depth, there twice. The last one is the right one, and
    that is the one Python keeps."""
    for path in spots(json.loads(text)):
        whole = {"all": json.loads(text)}
        *above, last = ("all",) + path
        part = whole
        for key in above:
            part = part[key]
        if path and isinstance(part, dict):
            fields = list(part.items())
            part.clear()
            part.update([("FIRST", 1)] + fields)
            yield path, json.dumps(whole["all"]).replace('"FIRST"', json.dumps(last))


# Names npm 11 takes and refuses for packages already there, by its own validate-npm-package-name. "@me/node_modules" is the
# one that only we refuse, because its folder can't be told from a folder of packages.
GOOD_NAMES = ("a", "A", "x.y", "~x", "7", "@me/x", "@_me/_x", "@me/-x", "@questing/app")
BAD_NAMES = (None, "", " ", "a b", "@me", "@me/", "a/b", "../x", ".", "..", ".x", "_bad", "-bad", "__proto__", "node_modules",
             "Node_Modules", "favicon.ico", "@me/node_modules", "@me/.x", "@/x", "@me/x/y", "a\n", "a%2f", "\u00e9", 5, True, [],
             ["x"], {}, {"x": 1})


class FakeGitHub:
    def __init__(self, issues=()):
        self.issues = [dict(i) for i in issues]
        self.writes = []

    def api(self, method, path, token, body=None):
        if method == "GET":
            page = int(path.rpartition("page=")[2])
            still_open = [i for i in self.issues if i.get("state", "open") == "open"]
            return still_open[(page - 1) * 100:page * 100]
        self.writes.append((method, path, body))
        if path.endswith("/issues"):
            made = dict(body, number=77, user={"login": mh.BOT})
            self.issues.append(made)
            return made
        if method == "PATCH":
            number = int(path.rpartition("/")[2])
            next(i for i in self.issues if i["number"] == number).update(body)
        return {}


def own_issue(number=5):
    return {"number": number, "title": mh.TITLE, "user": {"login": mh.BOT}, "body": mh.MARK + "\nold"}


class AuditTests(unittest.TestCase):
    def test_no_known_problem_is_ok(self):
        self.assertEqual(read(audit())[0], mh.OK)

    def test_high_or_critical_is_red(self):
        self.assertEqual(read(audit(high=1))[0], mh.RED)
        self.assertEqual(read(audit(critical=1))[0], mh.RED)

    def test_moderate_and_low_are_only_counted(self):
        state, line = read(audit(moderate=2, low=3))
        self.assertEqual(state, mh.OK)
        self.assertIn("2 moderate, 3 low", line)

    def test_the_public_line_never_names_a_package(self):
        self.assertNotIn("secret-pkg", read(audit(high=1))[1])

    def test_an_answer_that_cannot_be_read_is_never_ok(self):
        for text in ("", "oops", "[]", "null", "{}", '{"error": {"code": "ENOTFOUND"}}', '{"error": "x"}',
                     audit(packages=0), audit(packages=IN_LOCK - 1), audit(packages=IN_LOCK + 1)):
            self.assertEqual(read(text)[0], mh.NOT_RUN, text)

    def test_a_count_that_is_not_a_whole_number_from_zero_up_is_never_ok(self):
        for odd in (-1, 0.5, 3.0, True, False, "3", None, [], float("nan")):
            self.assertRaises(ValueError, mh.count, odd)
            for field in ("say_critical", "say_high", "say_moderate", "say_low", "say_info", "say_total", "packages"):
                text = audit(**{field: odd})
                self.assertEqual(read(text)[0], mh.NOT_RUN, text)
                self.assertEqual(self.ask(control(), text)[0][0], mh.NOT_RUN, text)

    def test_an_answer_that_is_incomplete_or_contradicts_itself_is_never_ok(self):
        whole = json.loads(audit())
        texts = [audit(named={"good": "critical"}), audit(named={"good": "critical"}, say_total=1), audit(say_total=1),
                 audit(named={"good": "low"}, low=1, say_total=2), audit(low=2, named={"good": "low"}),
                 audit(named={"good": "odd"}, say_total=1), audit(named={"good": None}, say_total=1), audit(say_odd=0),
                 json.dumps({"metadata": whole["metadata"]}), json.dumps(dict(whole, vulnerabilities=[])),
                 json.dumps(dict(whole, vulnerabilities={"a": {}})), audit(low=1, node="other")]
        for changes in ({"name": "other"}, {"name": None}, {"nodes": []}, {"nodes": None}, {"nodes": [""]},
                        {"nodes": ["node_modules/secret-pkg-low-0", "node_modules/other"]}):
            part = json.loads(audit(low=1))
            part["vulnerabilities"]["secret-pkg-low-0"].update(changes)
            texts.append(json.dumps(part))
        for field in whole["metadata"]["vulnerabilities"]:
            texts.append(audit(**{"say_" + field: 1}))
            part = json.loads(audit())
            del part["metadata"]["vulnerabilities"][field]
            texts.append(json.dumps(part))
        for text in texts:
            self.assertEqual(read(text)[0], mh.NOT_RUN, text)
            self.assertEqual(self.ask(control(), text)[0][0], mh.NOT_RUN, text)

    def test_a_lockfile_that_is_not_a_list_of_packages_could_not_run(self):
        good = {"version": "1.0.0", "license": "MIT"}
        for packages in (None, [], {}, "x", {"": {}}, {"": None, "node_modules/a": good}, [good, good],
                         {"node_modules/a": good, "node_modules/b": good}, {"": {}, "node_modules/a": None},
                         {"": {}, "node_modules/a": good, "node_modules/b": "x"}, {"": [], "node_modules/a": good},
                         {"": {"workspaces": [5]}, "node_modules/a": good},
                         {"": {"workspaces": 5}, "node_modules/a": good}):
            text = json.dumps({"packages": packages})
            for total in (0, 1, 2):
                self.assertEqual(self.ask(control(), audit(packages=total), ours=text)[0][0], mh.NOT_RUN, text)
            self.assertEqual(mh.license_result(text)[0], mh.NOT_RUN, text)
        for text in ("", "[]", "{}", "null"):
            self.assertEqual(self.ask(control(), audit(), ours=text)[0][0], mh.NOT_RUN, text)

    def test_any_part_of_the_wrong_kind_is_never_ok(self):
        ours = audit(low=1, named={"good": "low"})
        self.assertEqual(self.ask(control(), ours)[0][0], mh.OK)
        for path, text in with_one_part_wrong(control()):
            (state, _), asked = self.ask(text, ours)
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 1), (path, text))
        for path, text in with_one_part_wrong(ours):
            self.assertEqual(self.ask(control(), text)[0][0], mh.NOT_RUN, (path, text))

    def test_a_field_that_is_there_twice_is_never_ok(self):
        """Python keeps only the last one, so a high count of 1 and then 0 read as 0 (round 1 on PR 637)."""
        ours = audit(low=1, named={"good": "low"})
        for path, text in with_one_field_twice(control()):
            (state, _), asked = self.ask(text, ours)
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 1), text)
        for path, text in with_one_field_twice(ours):
            self.assertEqual(self.ask(control(), text)[0][0], mh.NOT_RUN, text)
        for path, text in with_one_field_twice(LOCK):
            (state, _), asked = self.ask(control(), ours, ours=text)
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 0), path)
            self.assertEqual(mh.license_result(text)[0], mh.NOT_RUN, path)

    def test_an_answer_too_deep_to_read_is_never_ok(self):
        deep = "[" * 100000
        self.assertEqual(self.ask(control(), deep, ends=(None, 1))[0][0], mh.NOT_RUN)
        self.assertEqual(mh.license_result(deep)[0], mh.NOT_RUN)

    def test_a_link_holds_the_package_it_leads_to(self):
        """A problem in "x" once passed at a link called x that leads to our own app (round 1 on PR 637)."""
        plain, link = {"version": "1.0.0", "license": "MIT"}, {"link": True, "resolved": "app"}

        def state(named, node="@questing/app", **extra):
            packages = {"": {"workspaces": ["app"]}, "app": {"name": "@questing/app"}, "node_modules/good": plain,
                        "node_modules/" + node: dict(link, **extra), "lib": dict(plain, name="real-lib")}
            if extra.get("resolved") == "other":
                packages["other"] = link
            answer = json.loads(audit(low=1, named={named: "low"}, node=node, packages=len(packages) - 1))
            return self.ask(control(), json.dumps(answer), ours=json.dumps({"packages": packages}))[0][0]

        self.assertEqual(state("@questing/app"), mh.OK)
        self.assertEqual(state("@questing/app", name="@questing/app"), mh.OK)
        for name in ("x", "@questing/app"):
            self.assertEqual(state(name, node="x"), mh.NOT_RUN)
            self.assertEqual(state(name, node="x", name="@questing/app"), mh.NOT_RUN)
        self.assertEqual(state("real-lib", resolved="lib"), mh.NOT_RUN)  # npm 11 never asks about "lib" then.
        self.assertEqual(state("x"), mh.NOT_RUN)
        for name in ("x", "@questing/app"):  # The link's own name can't differ from the package it leads to.
            self.assertEqual(state(name, name="x"), mh.NOT_RUN)
        for name, to in (("x", "lib"), ("x", "gone"), ("x", None), ("@questing/app", "other"), ("other", "other")):
            self.assertEqual(state(name, resolved=to), mh.NOT_RUN, (name, to))

    def test_only_true_makes_a_link(self):
        """npm reads false, 0 or null as a plain package, so its broken version was skipped (round 2 on PR 637)."""
        for odd in (False, None, 0, 1, "", "yes", "true", [], {}):
            for changes in ({"version": "0.0.8x"}, {}):
                packages = json.loads(lock(good="MIT"))["packages"]
                packages["node_modules/good"] = dict({"link": odd, "resolved": "app"}, **changes)
                answer = audit(low=1, named={"@questing/app": "low"}, node="good", packages=3)
                (state, _), asked = self.ask(control(), answer, ours=json.dumps({"packages": packages}))
                self.assertEqual((state, len(asked)), (mh.NOT_RUN, 0), (odd, changes))

    def test_a_link_may_only_lead_to_our_own_workspace(self):
        """npm 11 counts a package that a link leads to, but never asks about it (seen with npm 11.19.1)."""
        for to in ("lib", "node_modules/good"):
            packages = json.loads(lock(good="MIT"))["packages"]
            packages.update({"lib": {"name": "lib", "version": "1.0.0"}, "node_modules/lib": {"link": True, "resolved": to}})
            (state, _), asked = self.ask(control(), audit(packages=5), ours=json.dumps({"packages": packages}))
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 0), to)

    def test_a_package_npm_cannot_look_up_is_never_ok(self):
        """npm skips a package with a broken version without a word, but still counts it (seen with npm 10.9.9)."""
        def asked(**changes):
            packages = json.loads(lock(good="MIT"))["packages"]
            packages["node_modules/good"].update(changes)
            (state, _), asked = self.ask(control(), audit(packages=3), ours=json.dumps({"packages": packages}))
            return state, len(asked)

        for version in ("1.0.0", "10.20.30-rc.1", "1.0.0+build.5", "1.0.0-0.x-y+b", "1.0.0-" + "a" * 250):
            self.assertEqual(asked(version=version), (mh.OK, 2), version)
        for version in (None, "", "1", "1.0", "1.0.0x", "v1.0.0", " 1.0.0", "1.0.0\n", "latest", "^1.0.0", "\u0661.0.0", "01.0.0",
                        "1.0.0-01", "1.0.0-a..b", "1.0.0-", "1.0.0+", "9" * 17 + ".0.0", 1, ["1.0.0"], {},
                        "1.0.0-" + "a" * 251, "1.0.0+" + "a" * 251):  # npm compares at most 256 characters.
            self.assertEqual(asked(version=version), (mh.NOT_RUN, 0), version)
        for name in GOOD_NAMES:
            self.assertEqual(asked(name=name), (mh.OK, 2), name)
        for name in BAD_NAMES:
            self.assertEqual(asked(name=name), (mh.NOT_RUN, 0), name)

    def test_a_list_of_folders_must_be_a_real_list(self):
        """Text and objects can be looped over too, so each of these once passed as a list (round 4 on PR 607)."""
        other = {"version": "1.0.0", "license": "GPL-3.0"}
        for odd in ("x", {"x": True}, None, 5, True, [""], ["x", 5], [["x"]]):
            text = json.dumps({"packages": {"": {"workspaces": odd}, "x": other,
                                            "node_modules/a": {"version": "1.0.0", "license": "MIT"}}})
            self.assertEqual(mh.license_result(text)[0], mh.NOT_RUN, text)
            (state, _), asked = self.ask(control(), audit(packages=2), ours=text)
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 0), text)
        folder = "node_modules/minimist"
        for odd in ({folder: False}, folder, None, 5, True, [], {}, [folder, 5], [folder, ""], [[folder]]):
            first = json.loads(control())
            first["vulnerabilities"]["minimist"]["nodes"] = odd
            (state, _), asked = self.ask(json.dumps(first), audit())
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 1), odd)
        for odd in ({"node_modules/good": False}, "node_modules/good"):
            ours = json.loads(audit(low=1, named={"good": "low"}))
            ours["vulnerabilities"]["good"]["nodes"] = odd
            self.assertEqual(self.ask(control(), json.dumps(ours))[0][0], mh.NOT_RUN, odd)

    def test_a_problem_must_be_in_the_package_it_names(self):
        """The folder being in the lockfile isn't enough: it must hold that package (round 4 on PR 607)."""
        for name in ("not-installed", "secret-pkg-low-1"):
            text = audit(low=1, named={name: "low"}, node="good")
            self.assertEqual(self.ask(control(), text)[0][0], mh.NOT_RUN, name)
        mixed = json.loads(audit(low=1, named={"good": "low"}))
        mixed["vulnerabilities"]["good"]["nodes"].append("node_modules/secret-pkg-low-1")
        self.assertEqual(read(json.dumps(mixed))[0], mh.NOT_RUN)

    def test_a_package_is_known_by_its_real_name_wherever_it_is(self):
        """The names and folders npm 10.9.9 gives for a plain, nested, scoped, renamed and linked package."""
        plain = {"version": "1.0.0", "license": "MIT"}
        packages = {"": {"workspaces": ["app"]}, "app": {"name": "@questing/app"},
                    "node_modules/@questing/app": {"resolved": "app", "link": True},
                    "node_modules/bad": plain, "node_modules/a/node_modules/bad": plain, "node_modules/a": plain,
                    "node_modules/@me/bad": plain, "node_modules/safe": dict(plain, name="bad"),
                    "node_modules/@me/safe": dict(plain, name="bad")}

        def state(name, *folders):
            answer = json.loads(audit(high=1, named={name: "high"}, packages=len(packages) - 1))
            answer["vulnerabilities"][name]["nodes"] = list(folders)
            return self.ask(control(), json.dumps(answer), ours=json.dumps({"packages": packages}))[0][0]

        for name, folders in (("bad", ("node_modules/bad", "node_modules/a/node_modules/bad", "node_modules/safe",
                                       "node_modules/@me/safe")),
                              ("@me/bad", ("node_modules/@me/bad",)),
                              ("@questing/app", ("node_modules/@questing/app", "app"))):
            self.assertEqual(state(name, *folders), mh.RED, name)
        for name, folder in (("safe", "node_modules/safe"), ("@me/safe", "node_modules/@me/safe"),
                             ("bad", "node_modules/@me/bad"), ("@me/bad", "node_modules/bad"), ("app", "app"),
                             ("a", "node_modules/a/node_modules/bad")):
            self.assertEqual(state(name, folder), mh.NOT_RUN, (name, folder))

    def test_npm_must_end_the_way_its_answer_says(self):
        self.assertEqual(self.ask(control(), audit(low=1), ends=(1, 1))[0][0], mh.OK)
        self.assertEqual(self.ask(control(), audit(high=1), ends=(1, 1))[0][0], mh.RED)
        for end in (1, 2, -9, 137):
            self.assertEqual(self.ask(control(), audit(), ends=(1, end))[0][0], mh.NOT_RUN, end)
        for end in (0, 2, -9, 137):
            self.assertEqual(self.ask(control(), audit(low=1), ends=(1, end))[0][0], mh.NOT_RUN, end)
            (state, _), asked = self.ask(control(), audit(), ends=(end, 0))
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 1), end)

    def test_npm_missing_or_stuck_could_not_run(self):
        for trouble in (FileNotFoundError(), subprocess.TimeoutExpired("npm", 300)):
            for answers in ((trouble,), (control(), trouble)):
                result, asked = self.ask(*answers)
                self.assertEqual(result, (mh.NOT_RUN, "npm audit did not start or finish."), trouble)
                self.assertEqual(len(asked), len(answers), trouble)

    def test_npm_error_without_code_has_no_placeholder(self):
        for error in ({}, {"code": None}, {"code": ""}, {"code": "  "}, {"code": 7}, {"code": ["ENETDOWN"]},
                      {"code": True}):
            with self.subTest(error=error):
                self.assertEqual(read(json.dumps({"error": error})),
                                 (mh.NOT_RUN, "npm audit answered with an error."))
        self.assertEqual(read(json.dumps({"error": {"code": "ENETDOWN"}})),
                         (mh.NOT_RUN, "npm audit answered with an error (ENETDOWN)."))

    def test_npm_has_a_two_minute_timeout(self):
        with mock.patch.object(mh.subprocess, "run", return_value=mock.Mock(stdout="", returncode=0)) as run:
            mh.ask_npm("{}", LOCK)
        run.assert_called_once()
        self.assertEqual(run.call_args.kwargs["timeout"], 120)

    def ask(self, *answers, ours=LOCK, ends=(None, None)):
        """Run the audit with npm printing these texts and ending like this. Gives the result and what it got."""
        asked = []

        def npm(command, cwd, env, **_):
            files = {}
            for name in os.listdir(cwd):
                with open(os.path.join(cwd, name), encoding="utf-8") as file:
                    files[os.path.join(cwd, name)] = file.read()
            asked.append((command, files, json.loads(files[os.path.join(cwd, "package-lock.json")]), env))
            text, end = answers[len(asked) - 1], ends[len(asked) - 1]
            if isinstance(text, Exception):
                raise text
            return mock.Mock(stdout=text, returncode=ended(text) if end is None else end)

        home = os.getcwd()
        with tempfile.TemporaryDirectory() as repo:
            for name, text in (("package.json", "{}"), ("package-lock.json", ours),
                               (".npmrc", "offline=true")):
                with open(os.path.join(repo, name), "w", encoding="utf-8") as file:
                    file.write(text)
            os.chdir(repo)
            try:
                with mock.patch.object(mh.subprocess, "run", npm):
                    return mh.run_audit(), asked
            finally:
                os.chdir(home)

    def test_npm_must_find_a_known_problem_before_a_clean_answer_counts(self):
        (state, _), asked = self.ask(control(), audit())
        self.assertEqual(state, mh.OK)
        self.assertEqual([a[2] for a in asked], [mh.KNOWN_BAD_LOCK, json.loads(LOCK)])
        _, files, _, _ = asked[1]
        self.assertEqual({os.path.basename(path): text for path, text in files.items() if path.endswith(".json")},
                         {"package.json": "{}", "package-lock.json": LOCK})
        self.assertEqual(self.ask(control(), audit(high=1))[0][0], mh.RED)
        two = {"minimist": "critical", "other": "critical"}
        lying = json.loads(control())
        lying["vulnerabilities"]["minimist"]["name"] = "other"
        for first in (json.dumps(lying), control(at=["node_modules/other"]), audit(), audit(packages=4),
                      audit(high=1, packages=4), audit(critical=1, packages=4),
                      control(name="other"), control(severity="high"), control(severity="low"),
                      control(critical=2, named=two), control(packages=2), control(high=1), control(low=1),
                      control(info=1), control(high=1, named={"minimist": "critical", "other": "high"}),
                      control(say_critical=True), control(say_critical=0), control(say_high=-1), control(say_low=0.5),
                      control(say_total=2), "null", "[]", "{}", '{"error": {"code": "ENOTFOUND"}}'):
            (state, _), asked = self.ask(first, audit())
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 1), first)
        self.assertEqual(self.ask(control(), "{}")[0][0], mh.NOT_RUN)

    def test_the_known_problem_must_be_found_in_the_workspace(self):
        """The root has a fixed copy of the same package, so its name alone doesn't show npm looked at the workspace."""
        packages = mh.KNOWN_BAD_LOCK["packages"]
        at, root = "app/node_modules/minimist", "node_modules/minimist"
        self.assertEqual([path for path, item in packages.items() if item.get("version") == "0.0.8"], [at])
        self.assertEqual(self.ask(control(at=[at]), audit())[0][0], mh.OK)
        for where in ([root], [root, at], [at, root], [at, at], [], ["app"], ["node_modules/known-bad-app"], [at + "/"],
                      ["app/node_modules/x/node_modules/minimist"]):
            (state, _), asked = self.ask(control(at=where), audit())
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 1), where)
        extra = json.loads(control(low=1, named={"minimist": "critical", "known-bad-app": "low"}))
        extra["vulnerabilities"]["known-bad-app"]["nodes"] = ["app"]  # Really there, but it has no known problem.
        (state, _), asked = self.ask(json.dumps(extra), audit())
        self.assertEqual((state, len(asked)), (mh.NOT_RUN, 1))

    def test_every_npm_setting_the_answer_depends_on_is_set_here(self):
        for command, files, _, _ in self.ask(control(), audit())[1]:
            self.assertEqual(command[:2], ["npm", "audit"])
            self.assertLessEqual({"--package-lock-only", "--json", "--offline=false", "--audit=true",
                                  "--registry=https://registry.npmjs.org/", "--include=dev", "--include=optional",
                                  "--include=peer", "--audit-level=info"}, set(command))
            # No .npmrc from the repo.
            self.assertEqual(sorted(os.path.basename(path) for path in files),
                             ["global-settings", "package-lock.json", "package.json", "user-settings"])

    def test_npm_gets_no_setting_from_outside(self):
        """workspaces=false made npm leave out what only a workspace uses, and still count it."""
        needed = {"PATH": "/bin", "HOME": "/home/x", "https_proxy": "http://p", "HTTPS_PROXY": "http://p",
                  "HTTP_PROXY": "http://p", "NO_PROXY": "localhost", "NODE_EXTRA_CA_CERTS": "/ca.crt",
                  "SSL_CERT_FILE": "/ca.crt", "SSL_CERT_DIR": "/certs"}
        hostile = {"npm_config_workspaces": "false", "NPM_CONFIG_WORKSPACES": "false", "Npm_Config_Offline": "true",
                   "npm_config_userconfig": "/rc", "NPM_CONFIG_GLOBALCONFIG": "/rc", "NODE_ENV": "production",
                   "NODE_OPTIONS": "--require=/x.js", "PREFIX": "/x", "GH_TOKEN": "t"}
        with mock.patch.dict(os.environ, dict(needed, **hostile), clear=True):
            asked = self.ask(control(), audit())[1]
        self.assertEqual(len(asked), 2)
        for command, files, _, env in asked:
            self.assertEqual(env, needed)
            theirs = [option.partition("=")[2] for name in ("--userconfig=", "--globalconfig=") for option in command
                      if option.startswith(name)]
            self.assertEqual(len(set(theirs)), 2)  # npm refuses one file for both.
            self.assertEqual([files[path] for path in theirs], ["", ""])

    def test_only_a_workspace_uses_the_known_problem(self):
        packages = mh.KNOWN_BAD_LOCK["packages"]
        self.assertEqual(mh.KNOWN_BAD["workspaces"], ["app"])
        self.assertEqual(packages["app"]["devDependencies"], {"minimist": "0.0.8"})
        bad = packages["app/node_modules/minimist"]
        self.assertEqual((bad["version"], bad["dev"]), ("0.0.8", True))
        # With nothing under the root, npm ignores workspaces=false, and the known problem would prove nothing about it.
        self.assertEqual(mh.KNOWN_BAD["dependencies"], {"minimist": packages["node_modules/minimist"]["version"]})
        self.assertNotEqual(mh.KNOWN_BAD["dependencies"], {"minimist": "0.0.8"})
        mh.check_npm_can_look_up(packages)  # It holds to our own rules, so it is a fair test of the real lockfile.


class FileInputTests(unittest.TestCase):
    def test_run_audit_reports_each_unreadable_file_without_npm(self):
        for argument, name in (("package", "package.json"), ("lockfile", "package-lock.json")):
            for contents in (None, b"\xff"):
                with self.subTest(file=name, contents=contents), package_files(**{argument: contents}):
                    with mock.patch.object(mh, "ask_npm") as ask_npm:
                        self.assertEqual(mh.run_audit(), (mh.NOT_RUN, f"{name} could not be read."))
                    ask_npm.assert_not_called()

    def test_both_checks_report_the_exact_layout_failure(self):
        packages = json.loads(lock(good="MIT"))["packages"]
        cases = (
            ("not a list of packages", {"node_modules/good": []}),
            ("not clear if it is a link", {"node_modules/@questing/app": {"resolved": "app", "link": False}}),
            ("not a clear name", {"node_modules/good": {"name": "", "version": "1.0.0"}}),
            ("unsupported workspace path", {"": {"workspaces": ["app/*"]}}),
            ("not a local workspace", {"app": {"name": "@questing/app", "resolved": "elsewhere"}}),
            ("no link for the workspace name", {"app": {"version": "0.0.0"}}),
            ("duplicate workspace name", {"": {"workspaces": ["app", "lib"]}, "lib": {"name": "@questing/App"}}),
            ("noncanonical package path", {"lib/../good": {}}),
            ("ambiguous package path", {"APP": {"name": "@questing/app"}}),
            ("not a matching workspace link", {"node_modules/@questing/app": {"resolved": "other", "link": True}}),
        )
        failures = [(json.dumps({"packages": {**packages, **changed}}),
                     f"package-lock.json: {reason}.") for reason, changed in cases]
        failures.append(("{}", "package-lock.json has an invalid or unsupported package layout."))
        for lockfile, message in failures:
            with self.subTest(message=message), package_files(lockfile=lockfile.encode("utf-8")):
                with mock.patch.object(mh, "ask_npm") as ask_npm:
                    self.assertEqual(mh.run_audit(), (mh.NOT_RUN, message))
                ask_npm.assert_not_called()
                self.assertEqual(mh.run_licenses(), (mh.NOT_RUN, message))

    def test_only_audit_requires_a_whole_version(self):
        lockfile = b'{"packages": {"": {}, "node_modules/good": {"version": "1", "license": "MIT"}}}'
        with package_files(lockfile=lockfile):
            with mock.patch.object(mh, "ask_npm") as ask_npm:
                self.assertEqual(mh.run_audit(),
                                 (mh.NOT_RUN, "package-lock.json: npm would skip a package without a whole version."))
            ask_npm.assert_not_called()
            self.assertEqual(mh.run_licenses(), (mh.OK, "1 packages checked. Every license is allowed."))

    def test_layout_error_is_a_value_error(self):
        self.assertTrue(issubclass(mh.LockLayoutError, ValueError))


class LicenseTests(unittest.TestCase):
    def test_a_workspace_can_get_its_name_from_an_exact_folder_and_link(self):
        for folder in ("app", "lib/app"):
            packages = json.loads(lock(good="MIT"))["packages"]
            old_workspace = packages.pop("app")
            del old_workspace["name"]
            packages[folder] = old_workspace
            packages[""]["workspaces"] = [folder]
            del packages["node_modules/@questing/app"]
            packages["node_modules/app"] = {"resolved": folder, "link": True}
            text = json.dumps({"packages": packages})
            with self.subTest(folder=folder):
                self.assertEqual(mh.license_result(text)[0], mh.OK)
                (state, _), asked = AuditTests.ask(self, control(), audit(packages=len(packages) - 1), ours=text)
                self.assertEqual((state, len(asked)), (mh.OK, 2))
            for changed_link in ({}, {"resolved": "other", "link": True},
                                 {"resolved": folder, "link": True, "name": "other"}):
                with self.subTest(folder=folder, link=changed_link):
                    packages["node_modules/app"] = changed_link
                    text = json.dumps({"packages": packages})
                    self.assertEqual(mh.license_result(text)[0], mh.NOT_RUN)
                    (state, _), asked = AuditTests.ask(self, ours=text)
                    self.assertEqual((state, asked), (mh.NOT_RUN, []))

    def test_unsupported_paths_are_reported_before_npm_runs(self):
        def check(packages, message):
            text = json.dumps({"packages": packages})
            expected = (mh.NOT_RUN, message)
            self.assertEqual(mh.license_result(text), expected)
            self.assertEqual(AuditTests.ask(self, ours=text), (expected, []))

        packages = json.loads(lock(good="MIT"))["packages"]
        folder = "lib/node_modules/vendor"
        packages[""]["workspaces"].append(folder)
        packages[folder] = {"name": "vendor", "version": "1.0.0", "license": "MIT"}
        check(packages, "package-lock.json: unsupported workspace path.")

        packages = json.loads(lock(good="MIT"))["packages"]
        packages["lib/../plain"] = {"version": "1.0.0", "license": "MIT"}
        check(packages, "package-lock.json: noncanonical package path.")

        packages = json.loads(lock(good="MIT"))["packages"]
        workspace = packages.pop("app")
        for paths in (("app", "APP"), ("APP", "app")):
            with self.subTest(paths=paths):
                packages_with_aliases = dict(packages)
                for path in paths:
                    packages_with_aliases[path] = workspace
                check(packages_with_aliases, "package-lock.json: ambiguous package path.")

    def test_run_licenses_reports_an_unreadable_file(self):
        for content in (None, b"\xff"):
            with self.subTest(content=content), package_files(lockfile=content):
                self.assertEqual(mh.run_licenses(), (mh.NOT_RUN, "package-lock.json could not be read."))

    def test_allowed_and_dual_licenses(self):
        for text in ("MIT", "MPL-2.0", "(MIT OR GPL-2.0)", "GPL-2.0 OR MIT", "MIT and ISC"):
            self.assertTrue(mh.license_ok(text), text)

    def test_licenses_that_need_a_decision(self):
        for text in ("GPL-3.0", "AGPL-3.0", "LGPL-3.0-or-later", "MIT AND GPL-2.0", "MIT OR ISC AND GPL-2.0",
                     "SEE LICENSE IN x", "", None, {"type": "MIT"}):
            self.assertFalse(mh.license_ok(text), text)

    def state(self, path, license, tarball, **more):
        address = "https://registry.npmjs.org/%s/-/%s-1.0.0.tgz" % (tarball, tarball.rpartition("/")[2])
        item = {"version": "1.0.0", "license": license, "resolved": address}
        return mh.license_result(json.dumps({"packages": {"": {}, path: dict(item, **more)}}))

    def test_every_reviewed_package_is_fine_only_with_the_license_that_was_reviewed(self):
        for name, text in mh.REVIEWED.items():
            self.assertEqual(self.state("node_modules/" + name, text, name)[0], mh.OK, name)
            for other in ("GPL-3.0", text + " AND GPL-3.0", text + " OR GPL-3.0"):
                self.assertEqual(self.state("node_modules/" + name, other, name)[0], mh.RED, (name, other))

    def test_a_name_that_only_looks_like_a_reviewed_one_is_red(self):
        for name, text in (("@img/sharp-libvips-newplatform", "LGPL-3.0-or-later"),
                           ("@img/sharp-win32-newplatform", "LGPL-3.0-or-later"),
                           ("@img/sharp-win32-newplatform", "Apache-2.0 AND LGPL-3.0-or-later"),
                           ("elkjs-extra", "EPL-2.0"), ("@other/elkjs", "EPL-2.0")):
            self.assertEqual(self.state("node_modules/" + name, text, name)[0], mh.RED, name)

    def test_another_package_in_a_reviewed_folder_is_red_and_named_for_real(self):
        for path in ("node_modules/elkjs", "node_modules/a/node_modules/elkjs"):
            state, line = self.state(path, "EPL-2.0", "unreviewed-tool", name="unreviewed-tool")
            self.assertEqual(state, mh.RED, path)
            self.assertIn("unreviewed-tool 1.0.0 (EPL-2.0)", line)

    def test_a_reviewed_package_in_another_folder_is_still_itself(self):
        for path in ("node_modules/layout", "node_modules/a/node_modules/layout"):
            self.assertEqual(self.state(path, "EPL-2.0", "elkjs", name="elkjs")[0], mh.OK, path)

    def test_an_unclear_identity_never_gets_an_exception(self):
        path = "node_modules/elkjs"
        for name in (None, "", 5, ["elkjs"], {"a": 1}):
            for license in ("EPL-2.0", "MIT"):
                self.assertEqual(self.state(path, license, "elkjs", name=name)[0], mh.NOT_RUN, name)
        self.assertEqual(self.state(path, "EPL-2.0", "unreviewed-tool")[0], mh.RED)
        self.assertEqual(self.state(path, "EPL-2.0", "unreviewed-tool", name="elkjs")[0], mh.RED)
        for address in (None, "", "git+ssh://git@github.com/x/elkjs.git", "https://example.test/elkjs/-/x.tgz"):
            self.assertEqual(self.state(path, "EPL-2.0", "elkjs", resolved=address)[0], mh.RED, address)

    def test_the_whole_download_address_must_match(self):
        path, start = "node_modules/elkjs", "https://registry.npmjs.org/elkjs"
        for address in ("-extra/-/elkjs-1.0.0.tgz", "/elkjs-1.0.0.tgz", "/-/elkjs-1.0.1.tgz", "/-/other-1.0.0.tgz",
                        "/-/elkjs-1.0.0.tgz?x", "/-/../../other/-/elkjs-1.0.0.tgz"):
            self.assertEqual(self.state(path, "EPL-2.0", "elkjs", resolved=start + address)[0], mh.RED, address)
        for host in ("https://example.test/", "http://registry.npmjs.org/", "https://registry.npmjs.org.example.test/",
                     "https://example.test/https://registry.npmjs.org/"):
            self.assertEqual(self.state(path, "EPL-2.0", "elkjs", resolved=host + "elkjs/-/elkjs-1.0.0.tgz")[0], mh.RED,
                             host)
        for version in ("1.0.0/../../../other/-/other-1.0.0", "1.0.0\n", "", None, 1):
            address = "%s/-/elkjs-%s.tgz" % (start, version)
            self.assertEqual(self.state(path, "EPL-2.0", "elkjs", resolved=address, version=version)[0], mh.RED,
                             version)

    def test_any_part_of_the_wrong_kind_is_never_ok(self):
        for path, text in with_one_part_wrong(lock(good="MIT")):
            if path[-1:] != ("version",):  # Only the exceptions depend on the version.
                self.assertNotEqual(mh.license_result(text)[0], mh.OK, (path, text))

    def test_two_broken_names_that_agree_prove_nothing(self):
        """A workspace and its link with the same broken name were both skipped (round 1 on PR 637)."""
        for name in BAD_NAMES:
            for link in ({"name": name}, {}, {"name": "@questing/app"}, None):
                packages = json.loads(lock(good="MIT"))["packages"]
                packages["app"]["name"] = name
                packages["node_modules/@questing/app"].update(link or {})
                if link is None:
                    del packages["node_modules/@questing/app"]
                text = json.dumps({"packages": packages})
                self.assertEqual(mh.license_result(text)[0], mh.NOT_RUN, text)

    def test_a_workspace_is_skipped_only_when_npm_can_have_its_name(self):
        """The folder, the link and the workspace all said "_bad", so all three agreed (round 2 on PR 637)."""
        def state(name):
            packages = {"": {"workspaces": ["app"]}, "app": {"name": name}, "node_modules/good": {"license": "MIT"},
                        "node_modules/%s" % name: {"name": name, "link": True, "resolved": "app"}}
            return mh.license_result(json.dumps({"packages": packages}))

        for name in GOOD_NAMES:
            self.assertEqual(state(name), (mh.OK, "1 packages checked. Every license is allowed."), name)
        for name in BAD_NAMES:
            self.assertEqual(state(name)[0], mh.NOT_RUN, name)

    def test_the_same_wrong_value_in_two_places_is_never_ok(self):
        """One wrong part at a time can't show what happens when two wrong parts agree."""
        whole = json.loads(lock(good="MIT"))
        whole["packages"]["node_modules/@questing/app"]["name"] = "@questing/app"
        places = [path for path in spots(whole) if path[-1:] != ("version",)]
        for n, first in enumerate(places):
            for second in places[n + 1:]:
                if second[:len(first)] == first:
                    continue  # It is inside the first one.
                for odd in (None, True, 7, "", "x y", [], {}):
                    if odd == [] and "workspaces" in first + second:
                        continue  # No workspaces is fine by itself, and then nothing is skipped.
                    text = json.loads(json.dumps(whole))
                    for path in (first, second):
                        part = text
                        for key in path[:-1]:
                            part = part[key]
                        part[path[-1]] = odd
                    self.assertNotEqual(mh.license_result(json.dumps(text))[0], mh.OK, text)

    def test_only_our_own_packages_are_skipped(self):
        def result(extra):
            packages = dict(json.loads(lock(good="MIT"))["packages"], **extra)
            return mh.license_result(json.dumps({"packages": packages}))

        self.assertEqual(result({}), (mh.OK, "1 packages checked. Every license is allowed."))
        address = "https://registry.npmjs.org/x/-/x-1.0.0.tgz"
        state, line = result({"vendor/x": {"license": "GPL-3.0"}})
        self.assertEqual(state, mh.RED)
        self.assertIn("(GPL-3.0)", line)
        for path, item in (("node_modules/x", {"license": "GPL-3.0", "link": True}),
                           ("node_modules/x", {"license": "GPL-3.0", "link": True, "resolved": address}),
                           ("node_modules/x", {"license": "GPL-3.0", "link": True, "resolved": "vendor/x"}),
                           ("node_modules/x", {"license": "GPL-3.0", "link": "yes", "resolved": "app"}),
                           ("app", {"name": "@questing/app", "license": "GPL-3.0", "resolved": address}),
                           ("app", {"name": "@questing/app", "license": "GPL-3.0", "link": True}),
                           ("node_modules/@questing/app", {"license": "MIT", "link": "yes", "resolved": "app"}),
                           ("node_modules/x", {"license": "MIT", "link": True, "resolved": "gone"}),
                           ("node_modules/x", {"license": "MIT", "link": True, "name": None}),
                           ("node_modules/x", {"license": "MIT", "link": True, "resolved": "app"}),
                           ("node_modules/x", {"license": "MIT", "link": True, "resolved": "app/"}),
                           ("", {"workspaces": ["app", "node_modules/x"]})):
            extra = {path: item} if path else {path: item, "node_modules/x": {"license": "GPL-3.0"}}
            self.assertEqual(result(extra)[0], mh.NOT_RUN, (path, item))
            text = json.dumps({"packages": dict(json.loads(lock(good="MIT"))["packages"], **extra)})
            (state, _), asked = AuditTests.ask(self, control(), audit(), ours=text)
            self.assertEqual((state, len(asked)), (mh.NOT_RUN, 0), (path, item))
        link = {"license": "GPL-3.0", "link": True, "resolved": "gone"}
        gone = {"": {"workspaces": ["gone"]}, "node_modules/gone": link}
        self.assertEqual(mh.license_result(json.dumps({"packages": gone}))[0], mh.NOT_RUN)

    def test_workspace_ownership_before_either_exemption(self):
        def check(listed, *, vendor="vendor", change=None, valid=False):
            packages = json.loads(lock(good="MIT"))["packages"]
            packages[""]["workspaces"] = listed
            packages["app"].update(license="GPL-3.0")
            packages["lib/vendor"] = {"name": vendor, "version": "1.0.0", "license": "MIT"}
            if change:
                path, item = change
                packages[path] = item
            text = json.dumps({"packages": packages})
            (state, _), asked = AuditTests.ask(self, control(), audit(packages=len(packages) - 1), ours=text)
            with self.subTest(listed=listed, vendor=vendor, change=change):
                self.assertEqual((mh.license_result(text)[0], state, len(asked)),
                                 (mh.OK, mh.OK, 2) if valid else (mh.NOT_RUN, mh.NOT_RUN, 0))

        for pair in (["app", "lib/vendor"], ["lib/vendor", "app"]):
            check(pair, valid=True)
            for name in ("@questing/app", "@questing/App"):
                check(pair, vendor=name)
            check(pair, change=("node_modules/@questing/app", {"link": True, "resolved": "lib/vendor"}))
            check(pair, change=("lib/vendor", {"version": "1.0.0", "license": "MIT"}))
        for odd in ("!app", "!a*", "a*", "**", "{app,x}", "ap?", "[a]pp", "@(app)", "#app", "./app",
                    "app/", "/app", "app/.", "a//b", "../app", "\\app", "app ", "app\n", "node_modules/x", "APP"):
            for listed in (["app", odd], [odd, "app"]):
                check(listed, change=(odd, {"name": "odd", "version": "1.0.0", "license": "MIT"}))
        for odd in ("!app", "!a*"):
            check(["app", odd])
            check([odd, "app"])
        check(["app"], change=("node_modules/@questing/app", {"link": True, "resolved": "app", "name": "other"}))
        for listed in (["app", "app"], ["app", "gone"], ["gone", "app"]):
            check(listed)
        for alias in ("app/", "./app", "APP", "/app", "lib\\app"):
            check(["app"], change=(alias, {"name": "alias", "version": "1.0.0", "license": "MIT"}))

    def test_red_names_each_package_and_its_license(self):
        state, line = mh.license_result(lock(good="MIT", bad="GPL-3.0", none=None))
        self.assertEqual(state, mh.RED)
        self.assertIn("bad 1.0.0 (GPL-3.0), none 1.0.0 (no license)", line)
        self.assertNotIn("good", line)

    def test_a_nested_package_is_read_by_its_own_name(self):
        self.assertEqual(self.state("node_modules/a/node_modules/elkjs", "EPL-2.0", "elkjs")[0], mh.OK)

    def test_a_lockfile_that_cannot_be_read_is_never_ok(self):
        for text in ("", "[]", "{}", '{"packages": []}', '{"packages": {"": {}}}'):
            self.assertEqual(mh.license_result(text)[0], mh.NOT_RUN, text)

    def test_the_lockfile_in_this_repo_passes(self):
        with open(os.path.join(HERE, "..", "..", "package-lock.json"), encoding="utf-8") as file:
            state, line = mh.license_result(file.read())
        self.assertEqual(state, mh.OK, line)


class FinishTests(unittest.TestCase):
    def test_the_state_reaches_the_workflow_and_only_ok_passes_the_step(self):
        for state, code in ((mh.OK, 0), (mh.RED, 1), (mh.NOT_RUN, 1)):
            with tempfile.TemporaryDirectory() as folder:
                path = os.path.join(folder, "out")
                with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": path}), redirect_stdout(io.StringIO()) as out:
                    self.assertEqual(mh.finish((state, "line")), code)
                self.assertEqual(out.getvalue(), f"{state}: line\n")
                with open(path, encoding="utf-8") as file:
                    self.assertEqual(file.read(), "state=%s\n" % state)

    def test_unwritable_output_reports_failure_before_any_success(self):
        with tempfile.TemporaryDirectory() as folder, redirect_stdout(io.StringIO()) as out:
            with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": folder}):
                self.assertEqual(mh.finish((mh.OK, "line")), 1)
        self.assertEqual(out.getvalue(), "could not run: GITHUB_OUTPUT could not be written.\n")

    def test_clean_replaces_hash_and_open_bracket_individually(self):
        self.assertEqual(mh.clean("a#b[c"), "a?b?c")

    def test_text_from_outside_cannot_give_the_job_log_a_command(self):
        bad = "GPL\n::error::x\r\x1b[31m\u2028##[group]%0Ax"
        for result in (mh.license_result(lock(evil=bad)),
                       read(json.dumps({"error": {"code": bad}}))):
            out = io.StringIO()
            with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": ""}), redirect_stdout(out):
                self.assertEqual(mh.finish(result), 1)
            self.assertIn("GPL?::error::x??", out.getvalue())
            self.assertEqual(len(out.getvalue().splitlines()), 1)
            self.assertNotIn("##[", out.getvalue())
            self.assertNotIn("%", out.getvalue())  # GitHub reads %0A as a new line.


class ReportTests(unittest.TestCase):
    def run_report(self, github, **changes):
        env = dict(ENV, **changes)
        with mock.patch.object(mh.pr, "api", github.api), mock.patch.dict(os.environ, env), \
                redirect_stdout(io.StringIO()):
            return mh.run_report(env)

    def test_all_green_with_no_issue_writes_nothing(self):
        github = FakeGitHub()
        self.assertEqual(self.run_report(github), 0)
        self.assertEqual(github.writes, [])

    def test_a_red_check_opens_one_issue_that_names_it_and_links_the_run(self):
        github = FakeGitHub()
        self.run_report(github, TESTS="failure", LICENSES="red")
        [(method, path, body)] = github.writes
        self.assertEqual((method, path), ("POST", "/repos/o/r/issues"))
        self.assertEqual((body["title"], body["labels"]), (mh.TITLE, ["bug", "ready"]))
        self.assertIn("**Tests** failed.", body["body"])
        self.assertIn("**License check** failed.", body["body"])
        self.assertNotIn("**npm audit**", body["body"])
        self.assertIn(ENV["RUN_URL"], body["body"])

    def test_still_red_updates_the_same_issue_and_leaves_its_labels_alone(self):
        github = FakeGitHub()
        self.run_report(github, TESTS="failure")
        github.writes.clear()
        self.run_report(github, AUDIT="red")
        [(method, path, body)] = github.writes
        self.assertEqual((method, path, list(body)), ("PATCH", "/repos/o/r/issues/77", ["body"]))
        self.assertIn("**npm audit** failed.", body["body"])
        self.assertNotIn("**Tests**", body["body"])

    def test_green_again_closes_the_issue(self):
        github = FakeGitHub([own_issue()])
        self.run_report(github)
        self.assertEqual(github.issues[0]["state"], "closed")
        self.assertIn(ENV["RUN_URL"], github.writes[0][2]["body"])

    def test_a_check_that_did_not_finish_is_never_healthy(self):
        for changes in ({"TESTS": "cancelled"}, {"TESTS": "skipped"}, {"TESTS": ""}, {"AUDIT": ""},
                        {"LICENSES": "could not run"}):
            github = FakeGitHub([own_issue()])
            self.run_report(github, **changes)
            self.assertNotIn("state", github.issues[0], changes)
            self.assertIn("could not run.", github.issues[0]["body"], changes)

    def test_someone_elses_issue_or_a_pull_request_is_never_touched(self):
        others = [dict(own_issue(1), user={"login": "stranger"}), dict(own_issue(2), body="Main health"),
                  dict(own_issue(3), pull_request={"url": "x"})]
        github = FakeGitHub(others)
        self.run_report(github)
        self.assertEqual(github.writes, [])
        self.run_report(github, TESTS="failure")
        self.assertEqual([w[1] for w in github.writes], ["/repos/o/r/issues"])

    def test_the_marker_counts_only_at_the_start_of_the_text(self):
        for body in ("A quote: " + mh.MARK, "\n" + mh.MARK, "Main health\n" + mh.MARK + "\nold"):
            github = FakeGitHub([dict(own_issue(), body=body)])
            self.run_report(github)
            self.assertEqual(github.writes, [], body)

    def test_its_issue_is_found_on_a_later_page(self):
        others = [{"number": n, "user": {"login": "x"}, "body": ""} for n in range(100, 200)]
        github = FakeGitHub(others + [own_issue()])
        self.run_report(github, TESTS="failure")
        self.assertEqual([w[0] for w in github.writes], ["PATCH"])

    def test_github_refusing_fails_the_run(self):
        github = FakeGitHub()
        github.api = mock.Mock(side_effect=mh.pr.Refused("no"))
        self.assertEqual(self.run_report(github), 1)


if __name__ == "__main__":
    unittest.main()

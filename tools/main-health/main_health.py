#!/usr/bin/env python3
"""The daily check of main: npm audit, the license check, and the one "Main health" issue. No AI here.

  python3 tools/main-health/main_health.py audit      # reads package-lock.json, installs nothing
  python3 tools/main-health/main_health.py licenses
  python3 tools/main-health/main_health.py report     # only .github/workflows/main-health.yml runs this

The rules come from .agents/skills/dependency-check/SKILL.md. This repo is public, so the audit prints
counts only and never names a vulnerable package.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import post_result as pr  # noqa: E402

OK, RED, NOT_RUN = "ok", "red", "could not run"
WORDS = {RED: "failed", NOT_RUN: "could not run"}
BAD_LOCK_LAYOUT = "package-lock.json has an invalid or unsupported package layout."
TITLE = "Main health"
MARK = "<!-- questing-main-health -->"
BOT = "github-actions[bot]"

ALLOWED = {"MIT", "ISC", "BSD", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "CC0-1.0", "Unlicense",
           "BlueOak-1.0.0", "MPL-2.0", "MIT-0", "Python-2.0"}
# Packages whose license is not on the list above, but was looked at and accepted for how we use it.
# The review is in Questing-Ops, 08-legal/drafts/OSS-LICENSE-VERDICT.md. Each line is one exact package with the exact
# license text that was reviewed. No patterns: a new name or a new license text is red until someone reviews it.
# No versions either: a newer version with the same license text passes without a new look.
LIBVIPS = "@img/sharp-libvips-"  # Image library. Server only, never in the phone app.
REVIEWED = {
    LIBVIPS + "darwin-arm64": "LGPL-3.0-or-later",
    LIBVIPS + "darwin-x64": "LGPL-3.0-or-later",
    LIBVIPS + "linux-arm": "LGPL-3.0-or-later",
    LIBVIPS + "linux-arm64": "LGPL-3.0-or-later",
    LIBVIPS + "linux-ppc64": "LGPL-3.0-or-later",
    LIBVIPS + "linux-riscv64": "LGPL-3.0-or-later",
    LIBVIPS + "linux-s390x": "LGPL-3.0-or-later",
    LIBVIPS + "linux-x64": "LGPL-3.0-or-later",
    LIBVIPS + "linuxmusl-arm64": "LGPL-3.0-or-later",
    LIBVIPS + "linuxmusl-x64": "LGPL-3.0-or-later",
    # The same library, built into the package for other machines.
    "@img/sharp-win32-arm64": "Apache-2.0 AND LGPL-3.0-or-later",
    "@img/sharp-win32-ia32": "Apache-2.0 AND LGPL-3.0-or-later",
    "@img/sharp-win32-x64": "Apache-2.0 AND LGPL-3.0-or-later",
    "@img/sharp-wasm32": "Apache-2.0 AND LGPL-3.0-or-later AND MIT",
    "@expo-google-fonts/national-park": "MIT AND OFL-1.1",  # The app's font.
    "caniuse-lite": "CC-BY-4.0",  # Build tool data.
    "elkjs": "EPL-2.0",  # Part of a developer tool.
}
REGISTRY = "https://registry.npmjs.org/"
# npm can be told to stay offline, skip the audit, leave packages out or ask another registry, and it then still
# prints a clean report. So the settings the answer depends on are set here, and npm gets no others: ask_npm() gives it
# an empty settings file in place of each of its own, and only the KEEP part of our environment.
AUDIT = ["npm", "audit", "--package-lock-only", "--json", "--offline=false", "--audit=true", "--registry=" + REGISTRY,
         "--include=dev", "--include=optional", "--include=peer", "--audit-level=info"]
SETTINGS = {"--userconfig": "user-settings", "--globalconfig": "global-settings"}  # npm refuses one file for both.
# What npm needs to start and to reach the registry. No npm_config_ name, because each of those is a setting.
KEEP = {"PATH", "HOME", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"}
# A package with a known critical problem. npm must find it before we trust a clean answer. Only a workspace uses it, as
# a development package, because npm can leave out either kind and still count it. The root uses a fixed version of it,
# because npm never leaves a workspace's packages out when the root has none.
KNOWN_BAD = {"name": "known-bad", "version": "1.0.0", "workspaces": ["app"], "dependencies": {"minimist": "1.2.8"}}
KNOWN_BAD_AT = {"minimist": ["app/node_modules/minimist"]}  # Not the root's copy: that proves nothing about workspaces.
KNOWN_BAD_LOCK = {"name": "known-bad", "version": "1.0.0", "lockfileVersion": 3, "requires": True, "packages": {
    "": KNOWN_BAD, "app": {"name": "known-bad-app", "version": "1.0.0", "devDependencies": {"minimist": "0.0.8"}},
    "node_modules/known-bad-app": {"resolved": "app", "link": True},
    "node_modules/minimist": {"version": "1.2.8", "resolved": REGISTRY + "minimist/-/minimist-1.2.8.tgz"},
    "app/node_modules/minimist": {"version": "0.0.8", "dev": True,
                                  "resolved": REGISTRY + "minimist/-/minimist-0.0.8.tgz"}}}
LEVELS = ("critical", "high", "moderate", "low", "info")  # How bad npm can say a problem is.
PLAIN_FOLDER = re.compile(r"[0-9A-Za-z_-]+(/[0-9A-Za-z_-]+)*")
# A name npm can have in its registry. Only after a scope may it start with "_" or "-", and two names are never a package.
NAME = re.compile(r"(@[0-9A-Za-z_~-][0-9A-Za-z._~-]*/[0-9A-Za-z_~-]|[0-9A-Za-z~])[0-9A-Za-z._~-]*")
NOT_NAMES = ("node_modules", "favicon.ico")
# A whole version by the rules on semver.org. npm skips any other, such as 01.0.0 or 1.0.0-01, and any longer than this.
LONGEST_VERSION = 256
NUMBER, PART = r"(0|[1-9][0-9]{0,14})", r"(0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
VERSION = re.compile(r"{0}\.{0}\.{0}(-{1}(\.{1})*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?".format(NUMBER, PART))


class LockLayoutError(ValueError):
    """A lockfile rejection with a fixed public reason."""


def read_json(text):
    """The JSON in this text. A field that is there twice is an error, because Python would quietly keep only the last."""
    def once(pairs):
        fields = dict(pairs)
        if len(fields) != len(pairs):
            raise ValueError("a field is there twice")
        return fields

    try:
        return json.loads(text, object_pairs_hook=once)
    except RecursionError:
        raise ValueError("too deep to read")


def count(number):
    """A count from npm. Anything but a whole number from 0 up is an answer we can't read."""
    if type(number) is not int or number < 0:
        raise ValueError("not a count")
    return number


def folders(value):
    """A list of folders from npm. Text and objects can be looped over too, so only a real list of texts counts."""
    if not isinstance(value, list) or not all(isinstance(folder, str) and folder for folder in value):
        raise ValueError("not a list of folders")
    return value


def lock_packages(text):
    """The packages in the text of a package-lock.json, by folder. The first one, "", is the repo itself."""
    packages = read_json(text)["packages"]
    if not all(isinstance(item, dict) for item in packages.values()):
        raise LockLayoutError("not a list of packages")
    folders(packages[""].get("workspaces", []))  # No "" is a KeyError.
    return packages


def folder_name(path):
    """The name a folder gives the package in it, the way npm works it out: its last part, with the scope before it."""
    *above, last = path.split("/")
    return "%s/%s" % (above[-1], last) if above and above[-1].startswith("@") else last


def real_name(name):
    """True for a name that npm can have in its registry."""
    return isinstance(name, str) and bool(NAME.fullmatch(name)) and name.rpartition("/")[2].lower() not in NOT_NAMES


def whole_version(version):
    """True for a version that npm can compare with the versions that have a problem."""
    return isinstance(version, str) and len(version) <= LONGEST_VERSION and bool(VERSION.fullmatch(version))


def package_name(packages, path):
    """The real name of the package in this folder. This is the only place that says so. A link holds the package it leads
    to. npm writes "name" when that isn't the folder's name (an alias). An error when we can't tell for sure."""
    item, said = packages[path], []
    if "link" in item:
        if item["link"] is not True:  # npm only ever writes true. It treats false, 0 or null as a package, not a link.
            raise LockLayoutError("not clear if it is a link")
        said, path = [item["name"]] if "name" in item else [], item["resolved"]
        item = packages[path]  # A link that leads nowhere is a KeyError.
    name = item["name"] if "name" in item else folder_name(path)
    if "link" in item or not real_name(name) or said not in ([], [name]):
        raise LockLayoutError("not a clear name")
    return name


def check_npm_can_look_up(packages):
    """An error when npm would skip a package without a word, or look up another one. It needs a name and a whole version,
    and npm 11 also skips a package that a link leads to, so a link may only lead to one of our own workspaces."""
    for path in not_ours(packages):
        package_name(packages, path)
        if not whole_version(packages[path].get("version")):
            raise LockLayoutError("npm would skip a package without a whole version")


def named_problems(answer, packages):
    """Each package npm named and how bad it is. npm's own summary must say the same, or we can't read the answer."""
    named = {name: item["severity"] for name, item in answer["vulnerabilities"].items()}
    for name, item in answer["vulnerabilities"].items():
        where = folders(item["nodes"])  # Each must hold that package. A folder we don't have is a KeyError.
        if item["name"] != name or not where or any(package_name(packages, path) != name for path in where):
            raise ValueError("a problem in a package we didn't ask about")
    counts = {level: list(named.values()).count(level) for level in LEVELS}
    summary = {level: count(number) for level, number in answer["metadata"]["vulnerabilities"].items()}
    if sum(counts.values()) != len(named) or summary != dict(counts, total=len(named)):
        raise ValueError("npm's list and its summary don't agree")
    return named, counts


def audit_result(text, status, packages):
    """The state and one public line, from what `npm audit --json` printed about these packages and how it ended."""
    try:
        answer = read_json(text)
        if "error" in answer:
            code = answer["error"].get("code")
            detail = " (%s)" % code if isinstance(code, str) and code.strip() else ""
            return NOT_RUN, "npm audit answered with an error%s." % detail
        named, counts = named_problems(answer, packages)
        checked = count(answer["metadata"]["dependencies"]["total"])
    except (ValueError, KeyError, TypeError, AttributeError):
        return NOT_RUN, "npm audit gave no readable answer."
    if checked != len(packages) - 1 or not checked:
        return NOT_RUN, "npm audit looked at %d packages, but the lockfile has %d." % (checked, len(packages) - 1)
    if status != (1 if named else 0):  # With --audit-level=info, npm ends with 1 when it names any problem.
        return NOT_RUN, "npm audit did not end the way its answer says (exit %s)." % status
    line = "%d packages checked. Known problems: %s." % (
        checked, ", ".join("%d %s" % (counts[level], level) for level in LEVELS if level != "info"))
    return (RED if counts["critical"] or counts["high"] else OK), line


def ask_npm(package, lock):
    """What npm audit prints for these two files and how it ends, with no settings but ours."""
    with tempfile.TemporaryDirectory() as folder:
        for name, text in [("package.json", package), ("package-lock.json", lock)] + [(n, "") for n in SETTINGS.values()]:
            with open(os.path.join(folder, name), "w", encoding="utf-8") as file:
                file.write(text)
        command = AUDIT + ["%s=%s" % (option, os.path.join(folder, name)) for option, name in SETTINGS.items()]
        env = {name: value for name, value in os.environ.items() if name.upper() in KEEP}
        done = subprocess.run(command, cwd=folder, env=env, capture_output=True, text=True, timeout=120)
    return done.stdout, done.returncode


def run_audit():
    try:
        with open("package.json", encoding="utf-8") as package:
            package_text = package.read()
    except (OSError, ValueError):
        return NOT_RUN, "package.json could not be read."
    try:
        with open("package-lock.json", encoding="utf-8") as lock:
            lock_text = lock.read()
    except (OSError, ValueError):
        return NOT_RUN, "package-lock.json could not be read."
    try:
        packages = lock_packages(lock_text)
        check_npm_can_look_up(packages)
    except LockLayoutError as error:
        return NOT_RUN, "package-lock.json: %s." % error
    except (ValueError, KeyError, TypeError, AttributeError):
        return NOT_RUN, BAD_LOCK_LAYOUT
    try:
        control = ask_npm(json.dumps(KNOWN_BAD), json.dumps(KNOWN_BAD_LOCK))
        state, line = audit_result(*control, KNOWN_BAD_LOCK["packages"])
        if state == NOT_RUN:
            return state, line
        named = read_json(control[0])["vulnerabilities"]
        if {name: item["nodes"] for name, item in named.items()} != KNOWN_BAD_AT or named["minimist"]["severity"] != "critical":
            return NOT_RUN, "npm audit missed a known problem, so it cannot be trusted."
        return audit_result(*ask_npm(package_text, lock_text), packages)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.TimeoutExpired):
        return NOT_RUN, "npm audit did not start or finish."


def license_ok(text):
    """True when the license is allowed. "A OR B" needs one allowed part, "A AND B" needs all of them."""
    if not isinstance(text, str):
        return False
    text = text.strip()
    if text.startswith("(") and text.endswith(")"):
        text = text[1:-1]
    either = re.split(r"\s+or\s+", text, flags=re.I)
    both = re.split(r"\s+and\s+", text, flags=re.I)
    if len(either) > 1 and len(both) > 1:
        return False  # A mix of the two needs a person to read it.
    return any(part in ALLOWED for part in either) if len(either) > 1 else all(part in ALLOWED for part in both)


def reviewed(name, item):
    """True for a package on the REVIEWED list that is really that package: its whole download address must say so."""
    if not isinstance(name, str) or name not in REVIEWED or item.get("license") != REVIEWED[name]:
        return False
    version = item.get("version")
    if not isinstance(version, str) or not re.fullmatch(r"[0-9A-Za-z.+-]+", version):
        return False  # Anything else, such as a "/", could bend the address.
    return item.get("resolved") == "%s%s/-/%s-%s.tgz" % (REGISTRY, name, name.rpartition("/")[2], version)


def not_ours(packages):
    """Validate all workspace identities and links before either check skips a single entry."""
    links = {}
    ours = set()
    identities = set()
    for folder in packages[""].get("workspaces", []):
        if not PLAIN_FOLDER.fullmatch(folder) or "node_modules" in folder.lower().split("/"):
            raise LockLayoutError("unsupported workspace path")
        item = packages[folder]
        if "link" in item or "resolved" in item:
            raise LockLayoutError("not a local workspace")
        name = package_name(packages, folder)
        link_path = "node_modules/" + name
        # npm omits a name equal to the folder name. Require its matching link, which is validated below.
        if "name" not in item and packages.get(link_path, {}).get("link") is not True:
            raise LockLayoutError("no link for the workspace name")
        if name.lower() in identities:
            raise LockLayoutError("duplicate workspace name")
        identities.add(name.lower())
        ours.add(folder)
        links[link_path] = folder

    # npm normalizes paths. Even an unlisted key like "app/" can shadow a literal workspace.
    seen = set()
    for path, item in packages.items():
        if path and any(part in ("", ".", "..") for part in path.split("/")):
            raise LockLayoutError("noncanonical package path")
        if "\\" in path or path.lower() in seen:
            raise LockLayoutError("ambiguous package path")
        seen.add(path.lower())
        if "link" in item:
            if path not in links or item["resolved"] != links[path]:
                raise LockLayoutError("not a matching workspace link")
            package_name(packages, path)  # Also checks the link flag and any explicit name.
            ours.add(path)
    return [path for path in packages if path and path not in ours]


def license_result(text):
    """The state and one public line, from the text of package-lock.json."""
    try:
        packages = lock_packages(text)
        others = [(package_name(packages, path), packages[path])
                  for path in not_ours(packages)]
    except LockLayoutError as error:
        return NOT_RUN, "package-lock.json: %s." % error
    except (ValueError, KeyError, TypeError, AttributeError):
        return NOT_RUN, BAD_LOCK_LAYOUT
    if not others:
        return NOT_RUN, "package-lock.json lists no packages."
    bad = sorted({"%s %s (%s)" % (name, item.get("version"), item.get("license") or "no license")
                  for name, item in others
                  if not license_ok(item.get("license")) and not reviewed(name, item)})
    if bad:
        return RED, "Licenses that need a decision: %s." % ", ".join(bad)
    return OK, "%d packages checked. Every license is allowed." % len(others)


def run_licenses():
    try:
        with open("package-lock.json", encoding="utf-8") as lock:
            text = lock.read()
    except (OSError, ValueError):
        return NOT_RUN, "package-lock.json could not be read."
    return license_result(text)


def clean(line):
    """Safe to print in a job log. The lockfile and npm write part of it, and GitHub reads some log text as commands."""
    return re.sub(r"[^0-9A-Za-z .,:@/_+()-]", "?", line)


def finish(result):
    """Print the line, hand the state to the workflow, and fail the step unless all is well."""
    state, line = result
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        try:
            with open(output, "a", encoding="utf-8") as out:
                out.write("state=%s\n" % state)
        except OSError:
            print("could not run: GITHUB_OUTPUT could not be written.")
            return 1
    print("%s: %s" % (state, clean(line)))
    return 0 if state == OK else 1


def job_state(result):
    """A GitHub job result as one of our states. Cancelled, skipped or missing never counts as healthy."""
    return {"success": OK, "failure": RED}.get(result, NOT_RUN)


def step_state(state):
    return state if state in (OK, RED) else NOT_RUN


def issue_body(broken, sha, run_url, now):
    return "\n".join(
        [MARK, "The daily check of main found a problem.", ""]
        + ["- **%s** %s." % (name, WORDS[state]) for name, state in broken]
        + ["",
           "Checked %s on main at %s. [Open the run](%s)." % (now.strftime("%Y-%m-%d %H:%M UTC"), sha, run_url),
           "",
           "Finished result: every check above is green on main. If one could not run, start the workflow again "
           "before you change any code. Follow `.agents/skills/ci-failure-triage/SKILL.md` for tests and "
           "`.agents/skills/dependency-check/SKILL.md` for the other two. This repo is public, so never list "
           "vulnerable packages here.",
           "",
           "The daily check rewrites this text on every run, and closes the issue when everything is green. "
           "Put notes in comments."])


def open_issues(repo, token):
    """The open issues this check made itself. Someone else's issue with the same title is never touched."""
    found, page = [], 1
    while True:
        batch = pr.api("GET", "/repos/%s/issues?state=open&per_page=100&page=%d" % (repo, page), token)
        if not isinstance(batch, list):
            raise pr.Refused("GitHub sent an issue list that could not be read.")
        found += [i for i in batch if not i.get("pull_request") and (i.get("user") or {}).get("login") == BOT
                  and (i.get("body") or "").startswith(MARK)]
        if len(batch) < 100:
            return found
        page += 1


def report(checks, repo, token, sha, run_url, now):
    broken = [(name, state) for name, state in checks if state != OK]
    issues = open_issues(repo, token)
    if not broken:
        for issue in issues:
            path = "/repos/%s/issues/%d" % (repo, issue["number"])
            pr.api("POST", path + "/comments", token, {"body": "Everything is green again on main. [Open the run](%s)."
                                                               % run_url})
            pr.api("PATCH", path, token, {"state": "closed", "state_reason": "completed"})
            print("Closed issue #%d." % issue["number"])
        print("Main is healthy.")
        return
    body = issue_body(broken, sha, run_url, now)
    if issues:
        pr.api("PATCH", "/repos/%s/issues/%d" % (repo, issues[0]["number"]), token, {"body": body})
        print("Updated issue #%d." % issues[0]["number"])
        return
    # "ready" puts it on the job board. It is set once, so a later run never undoes a claim.
    made = pr.api("POST", "/repos/%s/issues" % repo, token,
                  {"title": TITLE, "body": body, "labels": ["bug", "ready"]})
    print("Opened issue #%d." % made["number"])


def run_report(env):
    checks = [("Tests", job_state(env.get("TESTS"))), ("npm audit", step_state(env.get("AUDIT"))),
              ("License check", step_state(env.get("LICENSES")))]
    try:
        report(checks, env["GITHUB_REPOSITORY"], pr.get_token(), env["GITHUB_SHA"], env["RUN_URL"],
               datetime.now(timezone.utc))
    except pr.Refused as err:
        print("The Main health issue could not be updated: %s" % err)
        return 1
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="The daily check of main.")
    parser.add_argument("job", choices=("audit", "licenses", "report"))
    job = parser.parse_args(argv).job
    if job == "report":
        return run_report(os.environ)
    return finish(run_audit() if job == "audit" else run_licenses())


if __name__ == "__main__":
    sys.exit(main())

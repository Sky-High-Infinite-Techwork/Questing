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
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import post_result as pr  # noqa: E402

OK, RED, NOT_RUN = "ok", "red", "could not run"
WORDS = {RED: "failed", NOT_RUN: "could not run"}
TITLE = "Main health"
MARK = "<!-- questing-main-health -->"
BOT = "github-actions[bot]"

ALLOWED = {"MIT", "ISC", "BSD", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "CC0-1.0", "Unlicense",
           "BlueOak-1.0.0", "MPL-2.0"}
# Packages whose license is not on the list above, but was looked at and accepted for how we use it.
# The review is in Questing-Ops, 08-legal/drafts/OSS-LICENSE-VERDICT.md. Each line is one exact package with the exact
# license text that was reviewed. No patterns: a new name or a new license text is red until someone reviews it.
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
    "argparse": "Python-2.0",  # Build tool.
    "@csstools/color-helpers": "MIT-0",  # Test tool.
}


def audit_result(text):
    """The state and one public line, from what `npm audit --json` printed."""
    try:
        answer = json.loads(text)
        if "error" in answer:
            return NOT_RUN, "npm audit answered with an error (%s)." % answer["error"].get("code")
        meta = answer["metadata"]
        counts = {level: int(meta["vulnerabilities"][level]) for level in ("critical", "high", "moderate", "low")}
        checked = int(meta["dependencies"]["total"])
    except (ValueError, KeyError, TypeError, AttributeError):
        return NOT_RUN, "npm audit gave no readable answer."
    if checked == 0:
        return NOT_RUN, "npm audit looked at no packages."
    line = "%d packages checked. Known problems: %s." % (
        checked, ", ".join("%d %s" % (number, level) for level, number in counts.items()))
    return (RED if counts["critical"] or counts["high"] else OK), line


def run_audit():
    try:
        done = subprocess.run(["npm", "audit", "--package-lock-only", "--json"],
                              capture_output=True, text=True, timeout=300)
    except (OSError, subprocess.TimeoutExpired):
        return NOT_RUN, "npm audit did not start or did not finish."
    return audit_result(done.stdout)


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


def package_name(path, item):
    """The real name. npm writes "name" when a package is installed in a folder with another name (an alias)."""
    return item["name"] if "name" in item else path.rpartition("node_modules/")[2]


def reviewed(name, item):
    """True for a package on the REVIEWED list that is really that package: its download address must say so too."""
    return (isinstance(name, str) and name in REVIEWED and item.get("license") == REVIEWED[name]
            and str(item.get("resolved")).startswith("https://registry.npmjs.org/%s/-/" % name))


def license_result(text):
    """The state and one public line, from the text of package-lock.json."""
    try:
        packages = json.loads(text)["packages"].items()
        # Our own packages sit outside node_modules, or are links to there.
        others = [(package_name(path, item), item) for path, item in packages
                  if "node_modules/" in path and not item.get("link")]
    except (ValueError, KeyError, TypeError, AttributeError):
        return NOT_RUN, "package-lock.json could not be read."
    if not others:
        return NOT_RUN, "package-lock.json lists no packages."
    bad = sorted({"%s %s (%s)" % (name, item.get("version"), item.get("license") or "no license")
                  for name, item in others if not license_ok(item.get("license")) and not reviewed(name, item)})
    if bad:
        return RED, "Licenses that need a decision: %s." % ", ".join(bad)
    return OK, "%d packages checked. Every license is allowed." % len(others)


def run_licenses():
    try:
        with open("package-lock.json", encoding="utf-8") as lock:
            return license_result(lock.read())
    except OSError:
        return NOT_RUN, "package-lock.json could not be read."


def finish(result):
    """Print the line, hand the state to the workflow, and fail the step unless all is well."""
    state, line = result
    print("%s: %s" % (state, line))
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as out:
            out.write("state=%s\n" % state)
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

#!/usr/bin/env python3
"""Print every lesson, then the ones that are due a guard. The rules are in LESSONS.md.

  python3 tools/stage-metrics/lessons.py

A repeat is its own file that names the first lesson, and this counts them. Nobody writes a running count, because two
pull requests open at once would both write the same number. It only reads files. It ends with 1 when it can't place a lesson.
"""
import json
import os
import re
import stat
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DUE = 3
LINE = re.compile(r"- (\d{4}-\d\d-\d\d) \| what: (.+)")
NAME = re.compile(r"\d{4}-\d\d-\d\d-\d+-[a-z0-9-]+\.md")
HIDDEN = re.compile(rb"[\x00-\x08\x0b-\x1f\x7f]")  # every control character but a tab and a new line. sandbox.py has the same one.


def shown(name):
    """A file name on one line. An odd one is quoted, so a new line in it can't start a line of its own in a log."""
    return name if re.fullmatch(r"[A-Za-z0-9_./-]+", name) else json.dumps(name)


def parse(line):
    """The date, the words after "what:", and the marks at the end of one lesson. None when it isn't a lesson."""
    found = LINE.fullmatch(line)
    if not found:
        return None
    what, *rest = found[2].split(" | ")
    marks = {key.strip(): value.strip() for key, _, value in (part.partition(":") for part in rest)}
    return {"line": line, "date": found[1], "what": what, "again": marks.get("again"), "guarded": "guarded" in marks,
            "count": int((re.match(r"\d+", marks.get("repeats", "")) or ["1"])[0])}


def read(root):
    """(the older lessons, {file name: lesson}, what could not be read)."""
    older, files, problems = [], {}, []

    def plain(is_kind, kind, *parts):
        """True when this is there and is the real thing. A link could show some other file as a lesson."""
        path = os.path.join(root, *parts)
        good = os.path.lexists(path) and is_kind(os.lstat(path).st_mode)
        if not good:
            problems.append("%s is not a plain %s, so it was not opened" % (shown("/".join(parts)), kind))
        return good

    def lines(*parts):
        """The lines of a file. A fault that stops the outside reviewer from reading it is said here too."""
        with open(os.path.join(root, *parts), "rb") as fh:
            raw = fh.read()
        try:
            raw.decode("utf-8")
        except UnicodeDecodeError as bad:
            problems.append("%s holds a byte that is not text, on line %d" % (shown("/".join(parts)), raw.count(b"\n", 0, bad.start) + 1))
        hidden = HIDDEN.search(raw)
        if hidden:
            problems.append("%s holds a Windows line end or another hidden character, on line %d"
                            % (shown("/".join(parts)), raw.count(b"\n", 0, hidden.start()) + 1))
        if raw and not raw.endswith(b"\n"):
            problems.append("%s has no new line at its end" % shown("/".join(parts)))
        return re.split(r"\r\n|\r|\n", raw.decode("utf-8", "replace"))

    if plain(stat.S_ISREG, "file", "LESSONS.md"):
        older = [lesson for lesson in map(parse, lines("LESSONS.md")) if lesson]
    folder = os.path.join(root, "metrics", "lessons")
    opened = plain(stat.S_ISDIR, "folder", "metrics") and plain(stat.S_ISDIR, "folder", "metrics", "lessons")
    for name in sorted(os.listdir(folder)) if opened else []:
        if not plain(stat.S_ISREG, "file", "metrics", "lessons", name):
            continue
        filled = [line for line in lines("metrics", "lessons", name) if line.strip()]
        lesson = parse(filled[0]) if len(filled) == 1 else None
        if not lesson:
            problems.append("%s does not hold one lesson in the format" % shown(name))
            continue
        if not NAME.fullmatch(name):
            problems.append("%s is not named date, number, short name" % shown(name))
        files[name] = dict(lesson, count=1)  # one file is one time, whatever it says
    return older, files, problems


def group(older, files):
    """({first lesson: every lesson about it}, repeats that name no lesson, or more than one)."""
    groups, problems = {i: [lesson] for i, lesson in enumerate(older)}, []

    def first(name):
        """The key of the first lesson that this file leads to."""
        seen = []
        while True:
            seen.append(name)
            again = files[name]["again"]
            if again is None:
                return name
            target = os.path.basename(again.strip("`"))
            target += "" if target.endswith(".md") else ".md"
            if target in seen:
                problems.append("%s leads back to itself" % shown(seen[0]))
                return min(seen[seen.index(target):])
            if target in files:
                name = target
                continue
            date, _, words = again.partition(" ")
            hits = [i for i, lesson in enumerate(older) if words and lesson["date"] == date and lesson["what"].startswith(words)]
            if len(hits) == 1:
                return hits[0]
            problems.append("%s: %s fits %s" % (shown(name), json.dumps("again: " + again), "%d lessons" % len(hits) if hits else "no lesson"))
            return again

    for name in files:
        groups.setdefault(first(name), []).append(files[name])
    return groups, sorted(set(problems))


def due(lessons):
    """True when it happened often enough and its newest reports are not all covered by a guard."""
    repeats = [lesson for lesson in lessons if lesson["again"]] or lessons
    return sum(lesson["count"] for lesson in lessons) >= DUE and not all(lesson["guarded"] for lesson in repeats)


def main(root=ROOT):
    older, files, problems = read(root)
    groups, lost = group(older, files)
    for lesson in older:
        print(lesson["line"])
    for name, lesson in files.items():
        print("%s\n  %s" % (shown(name), lesson["line"]))
    print("\n%d lessons." % (len(older) + len(files)))
    print("\nDue a guard, because it happened %d times or more:" % DUE)
    ready = [lessons for lessons in groups.values() if due(lessons)]
    for lessons in ready:
        print("- %d times: %s %s" % (sum(x["count"] for x in lessons), lessons[0]["date"], lessons[0]["what"]))
    if not ready:
        print("- none")
    for problem in problems + lost:
        print("Fix this: " + problem, file=sys.stderr)
    return 1 if problems + lost else 0


if __name__ == "__main__":
    sys.exit(main())

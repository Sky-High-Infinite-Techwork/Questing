"""What an outside model may never check: sign-in, payments, the ID check and safety features.

The team rule is in START-HERE.md, under "Teams working in parallel". Everything is refused, except a change where every
file is on the short ORDINARY list. Those are places where such a rule doesn't live, so the list does the work. The names,
jobs, descriptions and changed lines are a second net: they can only add a refusal, never let a change through.
Refusing too much only costs a wait for another checker. There is no option to skip this.

The rule is about what gets checked, not what gets read. While it checks an ordinary change, the model may open any other
file for context. That is a decision, not a gap: the repo is public, and the tool refuses to run if it stops being public.
Lessons are the exception. A lesson can quote anything, so hide_lessons leaves out the ones that a change couldn't carry.
"""

import re

RULE = "Checks on sign-in, payments, the ID check and safety features never go to OpenRouter"
# The rule also allows a human. The message leaves that out, so nobody asks Skyy, who does not review code.
WHO = "GPT, Grok or Claude can check it, whichever is from another company than the builder. Nothing was sent"

# Words in a file path, branch, title or job that put a change in one of the four areas. Too many matches only cost a
# wait for another checker. A missed one breaks the rule. Hiring is here for its card hold, settings for signing out.
AREAS = (
    ("the ID check", r"(?<![a-z])id[-_ ]?(check|verif|photo|scan)|(^|/)id/|identity|verif|background[-_ ]?check|kyc"),
    ("payments", r"(?<![a-z])pay|payment|payout|stripe|checkout|billing|wallet|refund|receipt|card[-_ ]hold|hiring|"
                 r"(?<![a-z])(hired?|tips?|tipping|tipped)(?![a-z])"),
    ("safety features", r"safe(?!ly)|(?<![a-z])sos(?![a-z])|panic|emergency|trip[-_ ]?shar|dispute|(?<![a-z])report|"
                        r"block(ed|ing)?[-_ ]?(people|person|users?|list)"),
    ("sign-in", r"(?<![a-z])(sign|log)(ed|ged|ing|ging)?[-_ ]?(in|up|out|ins|ups|outs)(?![a-z])|auth(?!ors?(?![a-z]))|account|"
                r"session|password|token|onboarding|settings|(?<![a-z])(otp|sms)(?![a-z])|login|phone[-_ ]code"),
)

# Words in a changed line that mean the same, in case a rule ends up in an ordinary file. Shorter than AREAS, because words
# like pay and "signed in" are all over ordinary work. A job's "dispute" status and a poster's idVerifiedOnly choice are not rules.
CODE = (
    ("the ID check", r"id[-_ ](not[-_ ])?verif(?!ied-only)|id[-_ ]check|identity|background[-_ ]?check"),
    ("payments", r"stripe|payout|refund|payments?[-_ .]?(service|provider|intent)|services\.payments|card[-_ ]hold"),
    ("safety features", r"safety|(?<![a-z])sos(?![a-z])|panic|emergency|dispute(?!\")|\"blocked\"|"
                        r"block(ed|er)[-_]?id|is[-_]blocked|blocked[-_]by|(?<![a-z])blocking:|blocked[-_ ](people|person|users?)"),
    ("sign-in", r"session[-_ ]token|password|sign[-_ ](in|out)[-_ ](code|token)|log[-_ ]?in[-_ ]code|who: ?[\"']anyone"),
)

# What our own tools add to a description. It says nothing about the work, but holds words like login and session.
FOOTER = re.compile(r'<!-- claude-projects-attribution: \{"github_login":"[\w-]+"\} -->|https://claude\.ai/code/[\w/?=&-]+')

# The shared look pieces that hold no rule from the four areas. They are named one by one, so a new file in app/ui/ is
# refused until someone reads it. Not here: the box people type phone numbers, codes and pay into, and its tests; the
# words for signing out; the line that gives the reason a thing was refused; and the gallery and the tests of sheet and states, which use them.
LOOK_PIECES = r"app/ui/(announce\.ts|(arrive|distance|toast)(\.test)?\.tsx|(button|icon|sheet|skeleton|states|status-line)\.tsx|light-tap\.ts)"

# The only places a change may touch: how the app looks, the map and its tiles, plain lists, and the lessons.
# Not here on purpose, though much of their work is ordinary: posting, quests, chat, profile, search, regulars and live work.
# They hold ID, block, dispute or pay rules, and shared/job-types.ts says which work needs a background check. Add a place only when none of the four areas can live in it.
ORDINARY = re.compile(
    LOOK_PIECES + r"|app/(look|theme|offline)/.+|app/screens/(map|offline)/.+|server/maps/.+|"
    r"shared/actions/maps(\.test)?\.ts|shared/(job-suggestions|service-area)(\.test)?\.ts|"
    r"(tests/journeys|\.maestro)/offline-maps/.+|tools/stage-metrics/.+|LESSONS\.md|metrics/lessons/\d{4}-\d\d-\d\d-\d+-[a-z0-9-]+\.md")

# A lesson can be about any part of the app, whatever its file is called, so its words are read too.
LESSON = re.compile(r"LESSONS\.md|metrics/lessons/.+")
# What looks private in a lesson: an address, a link, a phone number, a set value, a long code, or a character that can hide a word.
# The name of another lesson file is long too, but fine.
PRIVATE = re.compile(
    r"@|://|\+?\(?\d{3}\)?[-. ]?\d{3}[-. ]?\d{4}(?!\d)|\d{6}|(?i:key|secret|token|passw(or)?d|pwd|credentials?)[\"'`]?\s*[:=]|"
    r"(?<![\w+/=-])(?!\d{4}-\d\d-\d\d-\d+-[a-z-]+(?![\w+/=-]))(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Za-z])[\w+/=-]{20,}|[^\t -~]|"
    r"(?i:\d+ [\w. ]{1,30}\b(street|st|road|rd|lane|ln|avenue|ave|drive|dr|highway|hwy|way|court|ct)\b)")

# One lesson, wherever it turns up: in a file, a search, an old version or a piece of cut output. It starts at its date, or
# at the start of the line when the date is cut off.
MARK = r"\|\s*(what|why|root cause|role|again|repeats|guarded)\s*:.*"
LESSON_LINE = (re.compile(r"\d{4}-\d\d-\d\d\s*" + MARK, re.S), re.compile(r".*" + MARK, re.S))


def area_of(text, areas=AREAS):
    """Which of the four areas a name or a line of code hints at, or None."""
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", "-", text).lower()  # signIn reads like sign-in
    return next((area for area, words in areas if re.search(words, spaced)), None)


def code_refusal(diffs):
    """Why the changed lines may not go to an outside model, or None. diffs is {path: its diff}."""
    for path, diff in sorted(diffs.items()):
        for line in diff.split("\n"):  # only a real new line, or an odd break could hide the rest of a changed line
            area = area_of(line, CODE) if line[:1] in ("+", "-") else None
            if area:
                return "this pull request touches %s (a changed line in %s). %s. %s" % (area, path, RULE, WHO)
    return None


def lesson_refusal(diffs):
    """Why the changed lessons may not go to an outside model, or None. diffs is {path: its diff}, as git wrote it.

    Lessons are plain words, so they get every word that a description gets. The unchanged lines that git shows around a
    change are sent too, so they are read the same way. One that can't be read as plain text is refused.
    """
    for path, diff in sorted(diffs.items()):
        if not LESSON.fullmatch(path):
            continue
        head, cut, body = diff.partition("\n@@ ")
        if not cut or re.search(r"(?m)^(new|old|deleted)( file)? mode (?!100644$)|^index \S+ (?!100644$)", head):
            return "%s is not a plain text file. %s. %s" % (path, RULE, WHO)
        for line in ("@@ " + body).split("\n"):
            line = re.sub(r"^@@ -\d+(,\d+)? \+\d+(,\d+)? @@", "", line)  # git may repeat an older line after this
            area = area_of(line, AREAS + CODE)
            if area:
                return "this pull request touches %s (a line in the change to %s). %s. %s" % (area, path, RULE, WHO)
            if PRIVATE.search(line):  # the line itself is not repeated here
                return "a line in the change to %s may hold something private, so read it before anyone else does. %s" % (path, WHO)
    return None


def hide_lessons(text, all_of_it=False):
    """The text without the lessons an outside model may not see. all_of_it means every line comes from a lesson file."""
    lines = text.split("\n")
    for i, line in enumerate(lines):
        lesson = re.search(r".*", line, re.S) if all_of_it else LESSON_LINE[0].search(line) or LESSON_LINE[1].search(line)
        if lesson and (area_of(lesson.group(), AREAS + CODE) or PRIVATE.search(lesson.group())):
            lines[i] = line[:lesson.start()] + "[a lesson you can't see, because of what it is about. Say so in not_checked if it matters]"
    return "\n".join(lines)


def text_refusal(texts):
    """Why these descriptions may not go to an outside model, or None. texts is {what it is: its text}.

    They get every word that names, titles and changed lines get, so one work can't pass here and fail there.
    """
    for what, text in texts.items():
        for line in FOOTER.sub("", text or "").splitlines():
            area = area_of(line, AREAS + CODE)
            if area:
                return "this pull request touches %s (a line in %s). %s. %s" % (area, what, RULE, WHO)
    return None


def refusal(paths, names):
    """Why this change may not go to an outside model, or None when it may.

    paths are all its changed files. names are its branches, its title and the titles of its jobs.
    """
    for name in list(names) + sorted(paths):
        area = area_of(name)
        if area:
            return "this pull request touches %s (%s). %s. %s" % (area, name, RULE, WHO)
    unknown = sorted(p for p in paths if not ORDINARY.fullmatch(p))
    if unknown or not paths:
        shown = ", ".join(unknown[:3]) + (" and %d more" % (len(unknown) - 3) if len(unknown) > 3 else "")
        return "can't tell if this pull request stays clear of sign-in, payments, the ID check and safety features " \
               "(%s). %s. %s" % (shown or "no changed files", RULE, WHO)
    return None

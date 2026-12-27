"""What an outside model may never check: sign-in, payments, the ID check and safety features.

The team rule is in START-HERE.md, under "Teams working in parallel". A change goes to an outside model only when every
file in it is on the ORDINARY list, and neither its names nor its changed lines point at one of those areas. Everything else is refused, so a new
folder stays refused until someone adds it here. There is no option to skip this.

The rule is about what gets checked, not what gets read. While it checks an ordinary change, the model may open any other
file for context. That is a decision, not a gap: the repo is public, and the tool refuses to run if it stops being public.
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

# Words in a changed line that mean the same, for a rule kept in an ordinary file. Shorter than AREAS, because plain words
# like pay and "signed in" are all over ordinary work. A job's "dispute" status and a poster's idVerifiedOnly choice are not rules.
CODE = (
    ("the ID check", r"id[-_ ](not[-_ ])?verif(?!ied-only)|id[-_ ]check|identity|background[-_ ]?check"),
    ("payments", r"stripe|payout|refund|payments?[-_ .]?(service|provider|intent)|services\.payments|card[-_ ]hold"),
    ("safety features", r"safety|(?<![a-z])sos(?![a-z])|panic|emergency|dispute(?!\")|\"blocked\"|"
                        r"block(ed|er)[-_]?id|is[-_]blocked|blocked[-_]by|(?<![a-z])blocking:|blocked[-_ ](people|person|users?)"),
    ("sign-in", r"session[-_ ]token|password|sign[-_ ](in|out)[-_ ](code|token)|log[-_ ]?in[-_ ]code|who: ?[\"']anyone"),
)

# The same for a description, which says in plain words what the work is. Pay, hired and signed in are left out here too.
PLAIN = (
    ("payments", r"(?<![a-z])payments?(?![a-z])"),
    ("sign-in", r"(?<![a-z])(sign|log)(ing|ging)?[- ](in|up|out)(?![a-z])|(?<![a-z_])(login|logout|signup)(?![a-z])"),
)

# The files of sections that have nothing to do with the four areas. See PARTS.md for who owns what.
# Places that mix areas are left out on purpose: the database schema, the service slots, app/shell, packages, live work
# past its shifts and proof (refusing a fix opens a dispute and pauses pay), and the contracts that hold ID or block rules.
SECTIONS = r"(posting|map-and-search|chat-and-notifications|profile-and-portfolio|offline-maps|regulars-and-favorites)"
ORDINARY = re.compile(
    r"app/(look|theme|ui|assets|offline)/.+|"
    r"app/screens/(posting|quests|quest|map|offline|chat|notifications|profile|regulars)/.+|"
    r"server/src/(posting|search|chat|notifications|profile|regulars|live/(shifts|proof))/.+|server/maps/.+|"
    r"shared/actions/(search|maps)(\.test)?\.ts|"
    r"shared/(job-types|job-suggestions|service-area)(\.test)?\.ts|"
    r"tests/(race-)?database(\.test)?\.ts|(tests/journeys|\.maestro)/" + SECTIONS + r"/.+|"
    r"tools/stage-metrics/.+|LESSONS\.md|PARTS\.md")


def area_of(text, areas=AREAS):
    """Which of the four areas a name or a line of code hints at, or None."""
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", "-", text).lower()  # signIn reads like sign-in
    return next((area for area, words in areas if re.search(words, spaced)), None)


def code_refusal(diffs):
    """Why the changed lines may not go to an outside model, or None. diffs is {path: its diff}."""
    for path, diff in sorted(diffs.items()):
        for line in diff.splitlines():
            area = area_of(line, CODE) if line[:1] in ("+", "-") else None
            if area:
                return "this pull request touches %s (a changed line in %s). %s. %s" % (area, path, RULE, WHO)
    return None


def text_refusal(texts):
    """Why these descriptions may not go to an outside model, or None. texts is {what it is: its text}."""
    for what, text in texts.items():
        for line in (text or "").splitlines():
            area = area_of(line, CODE + PLAIN)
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

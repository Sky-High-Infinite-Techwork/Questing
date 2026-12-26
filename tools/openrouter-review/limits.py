"""What an outside model may never check: sign-in, payments, the ID check and safety features.

The team rule is in START-HERE.md, under "Teams working in parallel". A change goes to an outside model only when every
file in it is on the ORDINARY list and no name on it hints at one of those areas. Everything else is refused, so a new
folder stays refused until someone adds it here. There is no option to skip this.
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
                 r"(?<![a-z])(hire|tips?)(?![a-z])"),
    ("safety features", r"safety|(?<![a-z])sos(?![a-z])|panic|emergency|trip[-_ ]?shar|dispute|(?<![a-z])report|"
                        r"block(ed|ing)?[-_ ](people|person|users?|list)"),
    ("sign-in", r"(?<![a-z])(sign|log)[-_ ]?(ged[-_ ]?)?(in|up|out|ins|ups|outs)(?![a-z])|auth(?!ors?(?![a-z]))|account|"
                r"session|password|token|onboarding|settings|(?<![a-z])(otp|sms)(?![a-z])|login|phone[-_ ]code"),
)

# The files of sections that have nothing to do with the four areas. See PARTS.md for who owns what.
# Shared places that mix areas are left out on purpose: the database schema, the service slots, app/shell, packages.
SECTIONS = r"(posting|map-and-search|chat-and-notifications|live-work|profile-and-portfolio|offline-maps|regulars-and-favorites)"
ORDINARY = re.compile(
    r"app/(look|theme|ui|assets|offline)/.+|"
    r"app/screens/(posting|quests|quest|map|offline|chat|notifications|live|profile|regulars)/.+|"
    r"server/src/(posting|search|chat|notifications|profile|regulars|live/(shifts|proof|done))/.+|server/maps/.+|"
    r"shared/actions/(posting|search|maps|chat|live|regulars)(\.test)?\.ts|"
    r"shared/(job-types|job-suggestions|service-area)(\.test)?\.ts|"
    r"tests/(race-)?database(\.test)?\.ts|(tests/journeys|\.maestro)/" + SECTIONS + r"/.+|"
    r"tools/(cheap-ask|stage-metrics)/.+|LESSONS\.md|PARTS\.md")


def area_of(name):
    """Which of the four areas a name hints at, or None."""
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "-", name).lower()  # signIn reads like sign-in
    return next((area for area, words in AREAS if re.search(words, spaced)), None)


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

#!/usr/bin/env python3
"""Who takes a review or a fix next, from the one list of seats in seats.json.

  python3 tools/post-result/seats.py review --built claude --risky --tried dot --out grok
  python3 tools/post-result/seats.py fix --failed duet
  python3 tools/post-result/seats.py fix --failed duet,dot --plan-by grok

The order of the list is the order seats are asked in. --out names the seats that are out of usage now: live usage is
private, so whoever runs this passes it in. It only reads the list. It asks nobody and changes nothing.
"""
import argparse
import json
import os
import re
import sys

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "seats.json")
SWITCHES = ("available", "may_build", "may_review", "may_review_risky")
FIELDS = {"seat", "provider", "wake", "label"} | set(SWITCHES)
WAKES = ("comment", "label", None)  # what starts the seat. None: no listener, somebody runs it


def load(path=PATH):
    """The seats in order, and the minutes after which work nobody picked up moves on. A mistake in the file stops here,
    because a misspelled switch would otherwise quietly let a seat do what it may not."""
    with open(path, encoding="utf-8") as source:
        data = json.load(source)
    seats, minutes = data["seats"], data["hand_on_minutes"]
    if type(minutes) is not int or minutes <= 0:
        raise ValueError("hand_on_minutes must be a whole number above 0")
    for s in seats:
        if set(s) != FIELDS or any(type(s[k]) is not bool for k in SWITCHES) or s["wake"] not in WAKES:
            raise ValueError("seat %s needs exactly these fields: %s" % (s.get("seat"), ", ".join(sorted(FIELDS))))
        if s["wake"] == "label" and not s["label"]:
            raise ValueError("seat %s starts on a label, so it needs one" % s["seat"])
    names = [s["seat"] for s in seats]
    if not names or len(set(names)) != len(names):
        raise ValueError("every seat needs its own name")
    return seats, minutes


SEATS, HAND_ON_MINUTES = load()


def base(name):
    """dot-2 is a second session of seat dot."""
    return re.sub(r"-\d+$", "", name.strip().lower())


def working(seats, out):
    return [s for s in seats if s["available"] and s["seat"] not in out]


def paused(seats, out):
    """Every building seat is out, so all work waits. A seat that only reviews never runs it alone."""
    return not any(s["may_build"] for s in working(seats, out))


def may_review(seat, risky):
    return seat["may_review"] and (seat["may_review_risky"] or not risky)


def next_reviewer(built, risky, out=(), tried=(), seats=SEATS, own_company=False):
    """(step, seat) for a review that is still waiting. built: the companies that built it. tried: seats that were
    asked and did not take it, or that already did their part. own_company: another company already has its place on this
    risky work, so the builder's company may take the second one.

    step is "review", "last-resort" (the builder's company, another model, a fresh session), "evaluate" or "pause"."""
    if paused(seats, out):
        return "pause", None
    can = [s for s in working(seats, out) if may_review(s, risky)]
    for s in can:
        if s["provider"] not in built and s["seat"] not in tried:
            return "review", s["seat"]
    # The gate always wants another company on risky work, so a last resort alone would not count there.
    for s in can:
        if s["provider"] in built and (own_company or not risky):
            return "last-resort", s["seat"]
    return "evaluate", None


def next_fixer(failed, out=(), plan_by=None, seats=SEATS):
    """(step, seat) for a fix that hit its limit. failed: the seats that tried, the first builder first.

    One failed: the next building seat fixes it. Two failed, or nobody else builds: a seat that is neither of them
    evaluates it. Once that seat wrote the plan (plan_by), the work is ready again, but while every building seat is out
    it still waits. An evaluation is always a big job, so a seat that may not review risky work never gets one, and its
    plan does not count.
    step is "fix", "evaluate", "ready" or "pause". An evaluation with no seat waits for one to come back."""
    failed = {base(name) for name in failed}
    if not failed:
        raise ValueError("name at least one seat that failed this work")
    if plan_by is not None:
        # It may have run out of usage since it wrote the plan, so only what it may do counts here.
        planner = next((s for s in seats if s["seat"] == base(plan_by)), None)
        if planner is None:
            raise ValueError("seat %s is not on the list, so its plan does not count" % (plan_by or "(empty)"))
        if planner["seat"] in failed:
            raise ValueError("seat %s failed this work, so another seat writes the plan" % plan_by)
        if not may_review(planner, risky=True):
            raise ValueError("seat %s may not evaluate, so its plan does not count" % plan_by)
    if paused(seats, out):
        return "pause", None
    if plan_by is not None:
        return "ready", None
    others = [s for s in working(seats, out) if s["seat"] not in failed]
    if len(failed) < 2:
        for s in others:
            if s["may_build"]:
                return "fix", s["seat"]
    for s in others:
        if may_review(s, risky=True):
            return "evaluate", s["seat"]
    return "evaluate", None


def names(text):
    found = [base(n) for n in text.split(",") if n.strip()]
    unknown = [n for n in found if n not in [s["seat"] for s in SEATS]]
    if unknown:
        raise argparse.ArgumentTypeError("unknown seat %s. The list has %s" % (
            ", ".join(unknown), ", ".join(s["seat"] for s in SEATS)))
    return found


def companies(text):
    found = [n.strip().lower() for n in text.split(",") if n.strip()]
    known = [s["provider"] for s in SEATS] + ["human"]
    if not found or any(n not in known for n in found):
        raise argparse.ArgumentTypeError("companies must be from %s" % ", ".join(known))
    return found


SAYS = {
    "review": "Next: %s reviews it.",
    "last-resort": "Last resort: %s's company reviews it, on another model in a fresh session. No other company can.",
    "fix": "Next: %s fixes it.",
    "evaluate": "Evaluation: %s reviews the whole thing on its top model and writes the plan.",
    "nobody": "Evaluation: no seat may take this now. The next one back that did not build it evaluates it.",
    "ready": "Ready: the plan is written, so any seat that builds may claim it.",
    "pause": "Pause: every building seat is out. It waits until one is back.",
}


def say(step, seat):
    if step == "evaluate" and not seat:
        step = "nobody"
    return SAYS[step] % seat if seat else SAYS[step]


def main(argv=None):
    p = argparse.ArgumentParser(description="Who takes a waiting review or a failed fix next.")
    sub = p.add_subparsers(dest="action", required=True)
    review = sub.add_parser("review", help="who reviews it next")
    review.add_argument("--built", type=companies, required=True, help="the companies that built it, like claude,gpt")
    review.add_argument("--risky", action="store_true")
    review.add_argument("--tried", type=names, default=[], help="seats that were asked and did not take it")
    fix = sub.add_parser("fix", help="who takes a fix that hit its limit")
    fix.add_argument("--failed", type=names, required=True, help="the seats that tried, like duet,dot")
    fix.add_argument("--plan-by", help="the seat that wrote the plan after evaluation")
    for each in (review, fix):
        each.add_argument("--out", type=names, default=[], help="seats that are out of usage now")
    a = p.parse_args(argv)
    if a.action == "review":
        step = next_reviewer(a.built, a.risky, a.out, a.tried)
    else:
        try:
            step = next_fixer(a.failed, a.out, a.plan_by)
        except ValueError as err:
            print("Refused: %s." % err, file=sys.stderr)
            return 1
    print(say(*step))
    return 0


if __name__ == "__main__":
    sys.exit(main())

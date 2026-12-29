#!/usr/bin/env python3
"""Read the Questing-Ops usage board in memory. Never print the numbers.

Same STATUS.md source and Grok 95% rule as the dispatcher in PR #402. After that
lands, both tools can share one reader. Until then this file keeps the Grok rules.
Expired weekly snapshots are ignored, so a reset does not keep yesterday's percent.
"""
import base64
import os
import re
import sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import post_result as pr  # noqa: E402

GROK_CAP = 95
NEAR_LIMIT = 95  # Claude and GPT skip the day at this used percent, or when capped
STATUS_ROW = re.compile(
    r"^\|\s*(Claude|GPT|Grok)\s*\|\s*([a-z]+)\s*\|\s*([^|]+)\|", re.I | re.M)
USAGE_ROW = re.compile(
    r"^\|\s*((Claude|GPT|Grok),\s*weekly[^|]*)\|\s*([0-9]+(?:\.[0-9]+)?)\s*%\s*\|\s*([^|]+)\|\s*([^|]+)\|",
    re.I | re.M)
PROVIDER_WIDE = re.compile(r"all models|shared plan|\bCodex\b", re.I)
TIME_RE = re.compile(r"(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?")


def read_status(token):
    """Read STATUS.md from private Questing-Ops. On any failure, return empty."""
    try:
        data = pr.api("GET", "/repos/SkyyPlayz/Questing-Ops/contents/STATUS.md", token)
    except pr.Refused:
        return ""
    if not isinstance(data, dict) or not data.get("content"):
        return ""
    try:
        return base64.b64decode(data["content"]).decode("utf-8")
    except (ValueError, UnicodeError):
        return ""


def parse_board_time(text):
    found = TIME_RE.search(text or "")
    if not found:
        return None
    stamp = found.group(1) + " " + (found.group(2) or "00:00")
    try:
        return datetime.strptime(stamp, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def still_current(reset_text, now):
    reset = parse_board_time(reset_text)
    return reset is None or reset > now


def utc_now(now=None):
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def side_status(status_text, side, now=None):
    now = utc_now(now)
    for match in STATUS_ROW.finditer(status_text or ""):
        if match.group(1).lower() != side.lower():
            continue
        if not still_current(match.group(3), now):
            return ""
        return match.group(2).lower()
    return ""


def provider_wide(label):
    return bool(PROVIDER_WIDE.search(label or ""))


def side_percent(status_text, side, now=None):
    """Newest current weekly percent. Provider-wide rows win over model-only rows."""
    now = utc_now(now)
    current = []
    for match in USAGE_ROW.finditer(status_text or ""):
        if match.group(2).lower() != side.lower():
            continue
        if not still_current(match.group(4), now):
            continue
        current.append((provider_wide(match.group(1)), parse_board_time(match.group(5)),
                        float(match.group(3))))
    wide = [row for row in current if row[0]]
    chosen = wide or current
    best = None
    best_seen = None
    for _wide, seen, percent in chosen:
        if best is None or (seen and (best_seen is None or seen >= best_seen)):
            best = percent
            best_seen = seen
        elif seen is None and best_seen is None:
            best = percent
    return best


def grok_capped(status_text, now=None):
    """True when Grok is at or over 95%, the board says capped, or the reading is missing."""
    if not status_text:
        return True
    now = utc_now(now)
    if side_status(status_text, "Grok", now) == "capped":
        return True
    percent = side_percent(status_text, "Grok", now)
    if percent is None:
        return True
    return percent >= GROK_CAP


def near_limit(status_text, side, now=None):
    """True when that side is capped, or its current weekly used percent is at or over 95.

    A missing or unknown reading is not treated as near the limit, so one silent
    meter does not skip the day. An expired snapshot does not count.
    """
    now = utc_now(now)
    if side_status(status_text, side, now) == "capped":
        return True
    percent = side_percent(status_text, side, now)
    return percent is not None and percent >= NEAR_LIMIT


def both_near_limit(status_text, now=None):
    """Skip the day only when Claude and GPT are both near their limits."""
    return near_limit(status_text, "Claude", now) and near_limit(status_text, "GPT", now)

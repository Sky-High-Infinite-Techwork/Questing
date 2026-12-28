#!/usr/bin/env python3
"""Read the Questing-Ops usage board in memory. Never print the numbers.

PR #402's dispatcher reads the same STATUS.md. After that lands, Grok's cap check
uses its reader. Until then this file keeps the same Grok rules in one place.
"""
import base64
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import post_result as pr  # noqa: E402

GROK_CAP = 95
NEAR_LIMIT = 95  # Claude and GPT skip the day at this used percent, or when capped
STATUS_ROW = re.compile(r"^\|\s*(Claude|GPT|Grok)\s*\|\s*([a-z]+)\s*\|", re.I | re.M)
USAGE_ROW = re.compile(
    r"^\|\s*(Claude|GPT|Grok),\s*weekly[^|]*\|\s*([0-9]+(?:\.[0-9]+)?)\s*%", re.I | re.M)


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


def _dispatch_grok_capped():
    """Use #402's reader when that tool is on the tree."""
    path = os.path.join(HERE, "..", "dispatcher")
    if not os.path.isfile(os.path.join(path, "dispatch.py")):
        return None
    sys.path.insert(0, path)
    try:
        import dispatch  # noqa: E402
        return dispatch.grok_capped
    except (ImportError, AttributeError):
        return None


def grok_capped(status_text):
    """True when Grok is at or over 95%, the board says capped, or the reading is missing."""
    shared = _dispatch_grok_capped()
    if shared:
        return shared(status_text)
    if not status_text:
        return True
    row = re.search(r"^\|\s*Grok\s*\|\s*([a-z]+)\s*\|", status_text, re.I | re.M)
    if row and row.group(1).lower() == "capped":
        return True
    found = re.search(r"Grok,\s*weekly[^|]*\|\s*([0-9]+(?:\.[0-9]+)?)\s*%", status_text, re.I)
    if not found:
        return True
    return float(found.group(1)) >= GROK_CAP


def side_status(status_text, side):
    for match in STATUS_ROW.finditer(status_text or ""):
        if match.group(1).lower() == side.lower():
            return match.group(2).lower()
    return ""


def side_percent(status_text, side):
    for match in USAGE_ROW.finditer(status_text or ""):
        if match.group(1).lower() == side.lower():
            return float(match.group(2))
    return None


def near_limit(status_text, side):
    """True when that side is capped, or its weekly used percent is at or over 95.

    A missing or unknown reading is not treated as near the limit, so one silent
    meter does not skip the day.
    """
    status = side_status(status_text, side)
    if status == "capped":
        return True
    percent = side_percent(status_text, side)
    return percent is not None and percent >= NEAR_LIMIT


def both_near_limit(status_text):
    """Skip the day only when Claude and GPT are both near their limits."""
    return near_limit(status_text, "Claude") and near_limit(status_text, "GPT")

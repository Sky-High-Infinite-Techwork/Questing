"""What each kind of GitHub answer must hold before these tools use it.

Every field that a decision is made on is listed here, and is checked once, where the answer is read. A field that is
missing or odd is never taken as "no": that hid asks, drafts and the team's own work before. When a tool starts to use
a new field, add it here.
"""
import base64
import re
from datetime import datetime, timezone

# Every value GitHub documents for how an author belongs to a repository.
ASSOCIATIONS = ("OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR", "FIRST_TIMER", "FIRST_TIME_CONTRIBUTOR", "MANNEQUIN", "NONE")


def parse_time(value):
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def number(value):
    return type(value) is int and value > 0  # True is an int too, but it is no number


def text(value):
    return isinstance(value, str)


def name(value):
    return isinstance(value, str) and bool(re.fullmatch(r"\S+", value))


def words(value):
    return isinstance(value, str) and bool(value.strip())


def label(value):
    """GitHub trims a label's name, so one with a space around it is odd, and would not be found by its name. The same
    goes for one with a character that can't be seen."""
    return words(value) and value == value.strip() and value.isprintable()


def label_item(value):
    """GitHub documents an issue's label as an object with a name, or as only the name."""
    return label(value) or has({"name": label})(value)


def reason(value):
    """Why an issue has its state, like reopened. GitHub adds kinds, but never in another shape."""
    return isinstance(value, str) and bool(re.fullmatch(r"[a-z]+(?:_[a-z]+)*", value))


# How GitHub writes a repository. Anything else after it, like a stray "?", would make our own look like another one.
OWNER_AND_NAME = r"[A-Za-z0-9][A-Za-z0-9_-]*/[A-Za-z0-9._-]+"
REPO_URL = r"https://[A-Za-z0-9.:-]+(?:/api/v3)?/repos/(%s)" % OWNER_AND_NAME


def repo_url(value):
    return isinstance(value, str) and bool(re.fullmatch(REPO_URL, value))


def issue_url(value):
    return isinstance(value, str) and bool(re.fullmatch(REPO_URL + r"/issues/[1-9]\d*", value))


def pull_url(value):
    return isinstance(value, str) and bool(re.fullmatch(REPO_URL + r"/pulls/[1-9]\d*", value))


def repo_of(url):
    """The repository in an address that one of the checks above let through, in lower case."""
    return re.match(REPO_URL, url).group(1).lower()


def base64_text(value):
    """Text that GitHub packed as base64, in lines."""
    try:
        return isinstance(value, str) and bool(unpack(value))
    except ValueError:  # a broken packing, or bytes that are no text
        return False


def unpack(value):
    return base64.b64decode("".join(value.split()), validate=True).decode("utf-8")


def event_name(value):
    """The name of a kind of event. GitHub adds kinds, so an unknown one is fine, but one with a stray space or capital
    letter is not: it would look unknown, and skip the checks for the kind that it is."""
    return isinstance(value, str) and bool(re.fullmatch(r"[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*", value))


def yes_or_no(value):
    return isinstance(value, bool)


def time(value):
    return isinstance(value, str) and parse_time(value) is not None


def state(value):
    return value in ("open", "closed")


def association(value):
    return isinstance(value, str) and value.upper() in ASSOCIATIONS


def commit(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[0-9a-fA-F]{40}", value))


def full_name(value):
    return isinstance(value, str) and bool(re.fullmatch(OWNER_AND_NAME, value))


def file_status(value):
    """Every status GitHub documents for a changed file. A new one is refused, because it may move a file too."""
    return value in ("added", "removed", "modified", "renamed", "copied", "changed", "unchanged")


def count(value):
    return type(value) is int and value >= 0


def or_null(check):
    return lambda value: value is None or check(value)


def has(fields):
    return lambda value: not problem(value, fields)


def problem_if_there(item, fields):
    """The same as problem(), for fields that GitHub leaves out when they don't apply."""
    return problem(item, {key: check for key, check in fields.items() if key in item})


def list_of(fields, least=0):
    return lambda value: isinstance(value, list) and len(value) >= least and all(not problem(i, fields) for i in value)


def problem(item, fields):
    """The first of these fields that is missing or odd, or "" when all are fine. It never repeats what GitHub sent."""
    if not isinstance(item, dict):
        return "the whole answer"
    return next((key for key, check in fields.items() if key not in item or not check(item[key])), "")


LABELS = list_of({"name": label})
REPO = {"full_name": full_name}
CLAIM = {"author_association": association, "body": text}
COMMENT = dict(CLAIM, id=number, created_at=time)
FILE = {"content": base64_text}
CHECK_RUN = {"name": words, "status": words, "conclusion": or_null(text)}
# A job that a pull request links or names, read alone. It says who built the work and if it is risky.
JOB = {"number": number, "state": state, "state_reason": or_null(reason), "body": or_null(text),
       "labels": lambda value: isinstance(value, list) and all(label_item(item) for item in value)}
# GitHub leaves both of these out of most issues: the first unless it is a pull request, the second unless it is a part.
# An issue is passed over when it is a pull request, so a mark that only looks like one is refused.
PULL_MARK = {"pull_request": has({"url": pull_url})}
JOB_MAY_HAVE = {"parent_issue_url": or_null(issue_url)}
SUB_ISSUE = {"number": number, "state": state, "state_reason": or_null(reason),
             "repository_url": repo_url}
LINKED = {"number": number, "repository": has({"nameWithOwner": full_name})}
# An issue or a pull request that mentions another one.
MENTION = {"number": number, "body": or_null(text), "repository": has(REPO)}
CHANGED_FILE = {"filename": words, "status": file_status}
MOVED_FILE = {"previous_filename": words}
ISSUE = {"number": number, "state": state, "labels": LABELS, "created_at": time, "updated_at": time}
# One pull request, read alone.
PULL = {"number": number, "state": state, "draft": yes_or_no, "merged": yes_or_no, "merged_at": or_null(time),
        "title": text, "body": or_null(text), "labels": LABELS, "head": has({"ref": name, "sha": commit}),
        "base": has({"ref": name})}
# One pull request that was merged into the branch of another one, in a list.
PART_PULL = {"number": number, "body": or_null(text), "merged_at": or_null(time),
             "head": has({"ref": name, "repo": or_null(has(REPO))})}
# One pull request in a list. GitHub gives null for a fork that was deleted.
LISTED_PULL = {"number": number, "state": state, "draft": yes_or_no, "title": text, "body": or_null(text),
               "author_association": association, "created_at": time, "updated_at": time, "closed_at": or_null(time),
               "head": has({"ref": name, "sha": commit, "repo": or_null(has(REPO))}),
               "base": has({"ref": name, "repo": has(REPO)})}
EVENT = {"event": event_name}
# What happened on a job or a pull request, by the kind of event. Any other kind needs only its name.
EVENTS = {"commented": dict(CLAIM, created_at=time, updated_at=time),
          "reviewed": {"author_association": association, "submitted_at": time},
          "line-commented": {"comments": list_of({"author_association": association, "created_at": time}, least=1)}}


def pull_problem(pull):
    """The same as problem(), for one pull request read alone. Its three ways to say that it is merged must agree."""
    odd = problem(pull, PULL)
    if not odd and (pull["merged"] != (pull["merged_at"] is not None) or pull["merged"] and pull["state"] != "closed"):
        odd = "merged"
    return odd


def mark_problem(item):
    """The mark that an issue is really a pull request, when it has one. It must be about that same number."""
    odd = problem_if_there(item, PULL_MARK)
    if not odd and "pull_request" in item and int(item["pull_request"]["url"].rsplit("/", 1)[1]) != item["number"]:
        odd = "pull_request"
    return odd


def job_problem(item):
    return problem(item, JOB) or problem_if_there(item, JOB_MAY_HAVE) or mark_problem(item)


def mention_problem(item):
    odd = problem(item, MENTION) or mark_problem(item)
    if not odd and "pull_request" in item and repo_of(item["pull_request"]["url"]) != item["repository"]["full_name"].lower():
        odd = "pull_request"
    return odd

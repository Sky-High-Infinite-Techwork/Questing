"""Owns the locked box a review runs in: a throwaway checkout, and commands with no network, keys or login.

Commands run as the "nobody" user, in their own network and process space, with a clean environment.
They see the system tools, the checkout and nothing else of this machine. So code under review, or a model that was
tricked by it, cannot reach the internet, a login, or other work. Only the package download is online, and it runs
no code from the packages.
Needs Linux, root, unshare and setpriv. Without them it refuses, because a review with no box is not safe.
"""

import gzip
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request

NOBODY = 65534
OUTPUT_LIMIT = 12_000
DISK_LIMIT = 10 << 30  # all a review may write. Installing and building the whole app takes about 2 GB.
# No attributes from the change itself: they can tell git to show a file as "binary" and hide what is in it.
NO_ATTRIBUTES = "--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904"  # git's empty tree
GIT = ["git", "--literal-pathspecs", "-c", "core.hooksPath=/dev/null"]
NPM = "https://registry.npmjs.org/"
# How each of these files starts. Only a file with both the name and the start is named and not shown, because a script
# can start with any bytes, and code can have any name.
PICTURES = {".png": b"\x89PNG\r\n\x1a\n", ".jpg": b"\xff\xd8\xff", ".jpeg": b"\xff\xd8\xff", ".ttf": b"\0\1\0\0"}
LESSONS = ("LESSONS.md", "metrics/lessons")  # never in the box. limits.py decides which changed ones may be shown.
HIDDEN = re.compile(rb"[\x00-\x08\x0b-\x1f\x7f]")  # every control character but a tab and a new line. lessons.py has the same one.
PRISMA = "https://binaries.prisma.sh/all_commits/%s/debian-openssl-3.0.x/schema-engine.gz"
# The only parts of this machine the box can see, all read-only. Everything else is not there at all.
SYSTEM = ("/usr", "/etc/alternatives", "/etc/group", "/etc/hosts", "/etc/ld.so.cache", "/etc/localtime",
          "/etc/nsswitch.conf", "/etc/passwd", "/etc/ssl")
DEVICES = ("/dev/full", "/dev/null", "/dev/random", "/dev/urandom", "/dev/zero")
# Runs as root inside the new spaces. It builds an empty root, adds the parts above and the checkout, moves in,
# turns on a private localhost so tests can use local ports, then drops root before the command starts.
ENTER = """
import fcntl, json, os, resource, socket, struct, subprocess, sys
box = json.loads(sys.argv[1])
root = box["root"]

def mount(*args):
    subprocess.run(["mount"] + list(args), check=True)

def add(path, writable=False):
    target = root + path
    if os.path.isdir(path):
        os.makedirs(target, exist_ok=True)
    else:
        os.makedirs(os.path.dirname(target), exist_ok=True)
        open(target, "w").close()
    mount("--bind", path, target)
    if not writable:
        mount("-o", "remount,bind,ro", target)

mount("-t", "tmpfs", "-o", "mode=755", "tmpfs", root)
for path in box["system"]:
    if os.path.exists(path):
        add(path)
for path in ("/bin", "/lib", "/lib64", "/sbin"):
    if os.path.islink(path):
        os.symlink(os.readlink(path), root + path)
    elif os.path.isdir(path):
        add(path)
for path in box["devices"] + box["work"]:
    add(path, writable=True)
os.symlink("/proc/self/fd", root + "/dev/fd")
for path in ("/tmp", "/dev/shm"):
    os.mkdir(root + path)
    mount("-t", "tmpfs", "-o", "mode=1777,size=2g", "tmpfs", root + path)
os.mkdir(root + "/proc")
mount("-t", "proc", "proc", root + "/proc")
if not box["online"]:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    flags = struct.unpack("16sh", fcntl.ioctl(s, 0x8913, struct.pack("16sh", b"lo", 0)))[1]
    fcntl.ioctl(s, 0x8914, struct.pack("16sh", b"lo", flags | 1))
    s.close()
# Runaway code hits these before it can fill the disk or the process table. If memory runs out, the box dies first.
resource.setrlimit(resource.RLIMIT_FSIZE, (2 << 30, 2 << 30))
resource.setrlimit(resource.RLIMIT_NPROC, (4000, 4000))
with open("/proc/self/oom_score_adj", "w") as fh:
    fh.write("1000")
os.chroot(root)
os.chdir(box["work"][0])
os.execvp("setpriv", ["setpriv", "--reuid=65534", "--regid=65534", "--clear-groups", "--no-new-privs",
                      "--inh-caps=-all", "--bounding-set=-all", "bash", "-c", box["command"]])
"""


class SandboxError(Exception):
    """The review cannot run safely here. The message says why."""


def clean_env(home):
    node = shutil.which("node")
    path = [os.path.dirname(node)] if node else []
    return {"PATH": ":".join(path + ["/usr/local/bin", "/usr/bin", "/bin"]), "HOME": home, "TMPDIR": home,
            "LANG": "C.UTF-8", "CI": "1", "GIT_TERMINAL_PROMPT": "0"}


def download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "questing-review"})  # the default one is blocked
    with urllib.request.urlopen(request, timeout=120) as r:
        return r.read()


def prisma_engine(repo, folder):
    """Download the database tool that `prisma generate` would fetch, because the box has no network.

    Returns its path, or None when the repo does not use Prisma. Nothing downloaded is run here.
    """
    version_file = os.path.join(repo, "node_modules/@prisma/engines-version/package.json")
    if not os.path.isfile(version_file):
        return None
    with open(version_file, encoding="utf-8") as fh:
        commit = json.load(fh)["prisma"]["enginesVersion"]
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise SandboxError("the Prisma engine version could not be read")
    url = PRISMA % commit
    packed = download(url)
    wanted = download(url + ".sha256").decode().split()[0]
    if hashlib.sha256(packed).hexdigest() != wanted:
        raise SandboxError("the Prisma engine download did not match its checksum")
    path = os.path.join(folder, "schema-engine")
    with open(path, "wb") as fh:
        fh.write(gzip.decompress(packed))
    os.chmod(path, 0o755)
    return path


def quoted(value):
    """One value on one line, so nothing inside a lock file can look like a line of the list."""
    return json.dumps(value)


def lock_changes(old, new):
    """What a new package-lock.json changes, one line per package, or None when it can't be told.

    The raw change to a lock file is too long to read well: mostly checksums, which npm checks itself.
    """
    try:
        old, new = json.loads(old or "{}"), json.loads(new or "{}")
        was, now = old.pop("packages", {}), new.pop("packages", {})
        lines = ["Written by this script: every package this change adds (+), removes (-) or alters (~)."]
        if old != new:
            lines += ["Outside the package list: %s was %s, now %s" % (quoted(k), quoted(old.get(k)), quoted(new.get(k)))
                      for k in sorted(old.keys() | new.keys()) if old.get(k) != new.get(k)]
        for path in sorted(was.keys() | now.keys()):
            a, b = was.get(path), now.get(path)
            if a != b:
                line = "%s %s" % ("+" if a is None else "-" if b is None else "~", quoted(path or "(this repo)"))
                if a is None or b is None:
                    line += " " + quoted((a or b).get("version"))
                else:
                    line += "".join(", %s was %s, now %s" % (quoted(k), quoted(a.get(k)), quoted(b.get(k)))
                                    for k in sorted(a.keys() | b.keys()) if a.get(k) != b.get(k))
                if a is None:
                    name = b.get("name") or path.split("node_modules/")[-1]
                    source = str(b.get("resolved") or "")
                    if source and not source.startswith("%s%s/-/" % (NPM, name)):
                        line += ", from %s" % quoted(source)
                lines.append(line + (", runs an install script" if (b or {}).get("hasInstallScript") else ""))
    except (ValueError, TypeError, AttributeError, RecursionError):
        return None
    return "\n".join(lines) + "\n" if len(lines) > 1 else None


def check_packages(repo):
    """Refuse packages from anywhere but the public npm registry.

    The download runs with this machine's network, which may add a login to some sites. A lock file or npm setting that
    points elsewhere could pull private files into the box, where the model would read them.
    """
    for name in (".npmrc", "npm-shrinkwrap.json"):
        if os.path.lexists(os.path.join(repo, name)):
            raise SandboxError("%s can change where packages come from, so nothing was downloaded" % name)
    lock = os.path.join(repo, "package-lock.json")
    try:
        if os.path.islink(lock):
            raise ValueError("a link")
        with open(lock, encoding="utf-8") as fh:
            packages = json.load(fh)["packages"]
        if not packages or not all(isinstance(package, dict) for package in packages.values()):
            raise ValueError("no package list")
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        raise SandboxError("the package lock file could not be read, so nothing was downloaded")
    for path, package in packages.items():
        source = str(package.get("resolved") or "")
        if package.get("link") or not source:  # a folder of this repo, or part of another package
            safe = ":" not in source and (package.get("link") or package.get("inBundle") or "node_modules/" not in path)
        else:
            safe = source.startswith(NPM)
        if not safe:
            raise SandboxError("%s does not come from the public npm registry, so nothing was downloaded" % path[:200])


class Sandbox:
    def __init__(self, url, head, base):
        for need in ("unshare", "setpriv", "git", "bash"):
            if not shutil.which(need):
                raise SandboxError("%s is missing, so code cannot be run safely here" % need)
        if not hasattr(os, "geteuid") or os.geteuid() != 0:
            raise SandboxError("this needs a Linux container running as root, like a cloud session")
        self.dir = tempfile.mkdtemp(prefix="openrouter-review-", dir="/var/tmp")  # /tmp is covered in the box
        os.chmod(self.dir, 0o755)
        self.repo = os.path.join(self.dir, "repo")
        self.home = os.path.join(self.dir, "home")
        self.env = clean_env(self.home)
        self.tools = os.path.join(self.dir, "tools")  # what this script adds. The box can read it and never change it.
        self.root = os.path.join(self.dir, "root")
        os.mkdir(self.home)
        os.mkdir(self.tools)
        os.mkdir(self.root)
        self.free = shutil.disk_usage(self.dir).free
        try:
            self._checkout(url, head, base)
            self._give_away()
            code, out = self.run("id -u; ls -A / | tr '\\n' ' '; "
                                 "timeout 3 bash -c 'echo > /dev/tcp/1.1.1.1/443' 2>/dev/null && echo online; true", 20)
            seen = out.split()
            if code != 0 or seen[:1] != [str(NOBODY)] or not set(seen[1:]) <= self.expected():
                raise SandboxError("the locked box did not hold, so nothing was run")
        except BaseException:
            self.close()
            raise

    def expected(self):
        """The top folders a locked box may show."""
        return {"bin", "lib", "lib64", "sbin", "tmp", "proc", "dev"} | {
            path.split("/")[1] for path in self.system() + [self.dir]}

    def system(self):
        node = shutil.which("node")
        return list(SYSTEM) + [self.tools] + ([os.path.dirname(os.path.dirname(os.path.realpath(node)))] if node else [])

    def _git(self, *args):
        """Git's output. This runs outside the box, so it ignores this machine's git settings: a change can name a filter
        in them, and git would run it. Only the fetch keeps them, for the network. It writes no files a filter sees."""
        env = None
        if args[0] != "fetch":
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
            env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                       HOME=os.devnull, XDG_CONFIG_HOME=os.devnull)  # the last two are for git before 2.32
        done = subprocess.run(GIT + ["-C", self.repo] + list(args), capture_output=True, env=env)
        if done.returncode:
            raise SandboxError("git %s failed: %s" % (args[0] if args[0] != NO_ATTRIBUTES else args[1],
                                                       done.stderr.decode("utf-8", "replace").strip()[:300]))
        return done.stdout.decode("utf-8", "surrogateescape")  # bytes stay as they are, line ends included

    def _checkout(self, url, head, base):
        os.mkdir(self.repo)
        self._git("init", "-q")
        self._git("fetch", "-q", "--no-tags", "--no-recurse-submodules", url, head, base)
        merge_base = self._git("merge-base", base, head).strip()
        self.diffs, self.stat = self.changes(merge_base, head)
        self._check_lessons_are_text(head)
        self._keep_two_versions(merge_base, head)

    def _keep_two_versions(self, base, head):
        """Leave only the version before the change and the one after it, both without the lessons, and check out the second.

        A lesson can quote anything, and a command can cut or reshape what it prints, so no search of the output can find
        every one. What isn't in the box can't come out of it. Older versions and commit messages can hold lessons too, so
        the history is left behind. Raises when a lesson could be somewhere else, behind a link.
        """
        kept = None
        for version, what in ((base, "before the change"), (head, "after the change")):
            found = self._git("ls-tree", "-r", "-z", version, "--", *LESSONS) + self._git("ls-tree", "-z", version, "--", "metrics")
            if not all(re.match(r"100(644|755) blob |040000 tree ", entry) for entry in found.split("\0")[:-1]):
                raise SandboxError("a lesson, or the folder it is in, is a link or a submodule, so the lessons can't be left out of the box")
            self._git("read-tree", version)
            self._git("rm", "-r", "-f", "-q", "--cached", "--ignore-unmatch", "--", *LESSONS)
            kept = self._git("-c", "user.name=review", "-c", "user.email=review@localhost", "commit-tree", self._git("write-tree").strip(),
                             *(["-p", kept] if kept else []), "-m", "The version %s, %s, without its lessons" % (what, version)).strip()
        self._git("update-ref", "refs/heads/kept", kept)
        whole = self.repo + "-whole"
        os.rename(self.repo, whole)
        os.mkdir(self.repo)
        self._git("init", "-q")
        self._git("fetch", "-q", "--no-tags", "--no-recurse-submodules", whole, "refs/heads/kept")  # copies only what it needs
        shutil.rmtree(whole)
        self._git("checkout", "-q", "--detach", kept)
        self._git("update-ref", "refs/heads/review-base", kept + "^")
        if re.search(r"(?m)^\w+ (%s)(/|$)" % "|".join(map(re.escape, LESSONS)), self._git("rev-list", "--objects", "--all")):
            raise SandboxError("the lessons could not be left out of the box")

    def _file(self, version, path):
        """A file's text in one version, or nothing when it is not there."""
        there = self._git("ls-tree", "-z", version, "--", path)
        if there.startswith("160000 "):
            raise SandboxError("%s is a submodule. What it holds is in another repo, so the change can't be read in full" % quoted(path[:200]))
        return self._git("cat-file", "blob", "%s:%s" % (version, path)) if there else ""

    def _check_lessons_are_text(self, head):
        """Raises when a changed lesson has a fault that tools/stage-metrics/lessons.py reports too.

        The whole file is read here, because a fault can be far from the changed lines, and then no diff shows it. Nothing
        that is read here is sent. A link or a submodule is left for _keep_two_versions, which stops on every one of them.
        """
        for path in sorted(self.diffs):
            if path != LESSONS[0] and not path.startswith(LESSONS[1] + "/"):
                continue
            if not self._git("ls-tree", "-z", head, "--", path).startswith(("100644 ", "100755 ")):
                continue
            raw = self._file(head, path).encode("utf-8", "surrogateescape")
            try:
                raw.decode("utf-8")
            except UnicodeDecodeError as bad:
                raise SandboxError("%s holds a byte that is not text, on line %d, so take it out. Nothing was sent"
                                   % (quoted(path[:200]), raw.count(b"\n", 0, bad.start) + 1)) from None
            hidden = HIDDEN.search(raw)
            if hidden:
                raise SandboxError("%s holds a Windows line end or another hidden character, on line %d, so take it out. Nothing was sent"
                                   % (quoted(path[:200]), raw.count(b"\n", 0, hidden.start()) + 1))
            if raw and not raw.endswith(b"\n"):
                raise SandboxError("%s has no new line at its end, so add one. Nothing was sent" % quoted(path[:200]))

    def changes(self, base, head):
        """({path: its diff} for every changed file, a summary). Git gives the names, so an odd one can't hide a file."""
        diff = [NO_ATTRIBUTES, "diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--submodule=short"]
        # --text, because one odd byte would make git show a whole code file as "Binary files differ".
        paths = self._git(*diff, "--name-only", "-z", base, head).split("\0")[:-1]
        diffs = {path: self._git(*diff, "--text", base, head, "--", path) for path in paths}
        if not all(diffs.values()):
            raise SandboxError("a changed file has no diff, so the change can't be read in full")
        for path in paths:
            if os.path.basename(path) == "package-lock.json":
                diffs[path] = lock_changes(*(self._file(version, path) for version in (base, head))) or diffs[path]
                continue
            shown = (self._file(head, path) or self._file(base, path)).encode("utf-8", "surrogateescape")
            start = PICTURES.get(os.path.splitext(path)[1].lower())
            if start and shown.startswith(start):
                diffs[path] = "A picture or font of %d bytes, added, changed or removed. You can't see it, so name it in " \
                              "not_checked.\n" % len(shown)
        return diffs, self._git(*diff, "--stat=200", base, head)

    def _give_away(self):
        subprocess.run(["chown", "-R", "-h", "%d:%d" % (NOBODY, NOBODY), self.repo, self.home], check=True)

    def install(self):
        """Install locked packages. Downloads run no package code; package scripts then run inside the box."""
        if not os.path.exists(os.path.join(self.repo, "package-lock.json")):
            return "No packages to install."
        check_packages(self.repo)
        code, out = self.run("npm ci --ignore-scripts --no-audit --no-fund --registry=%s" % NPM, 600, online=True)
        if code:
            return "npm ci failed:\n" + out[-2000:]
        try:
            engine = prisma_engine(self.repo, self.tools)
        except (OSError, ValueError, KeyError) as err:
            return "npm ci passed, but the Prisma engine could not be downloaded (%s)." % type(err).__name__
        if engine:
            self.env["PRISMA_SCHEMA_ENGINE_BINARY"] = engine
        code, out = self.run("npm rebuild", 300)
        return "npm ci passed. npm rebuild, with no network, ended with exit code %d.\n%s" % (code, out[-1000:])

    def run(self, command, timeout=300, online=False):
        """(exit code, output) of one command in the box. Everything it started is gone when this returns.

        online is only for the package download. A model can never set it.
        """
        env, system = dict(self.env), self.system()
        if online:
            system.append("/etc/resolv.conf")
            env.update({k: v for k, v in os.environ.items() if k.lower() in ("https_proxy", "http_proxy", "no_proxy")})
            if os.environ.get("NODE_EXTRA_CA_CERTS"):
                env["NODE_EXTRA_CA_CERTS"] = shutil.copy(os.environ["NODE_EXTRA_CA_CERTS"], self.tools)
                os.chmod(env["NODE_EXTRA_CA_CERTS"], 0o644)
        box = {"root": self.root, "system": system, "devices": list(DEVICES), "work": [self.repo, self.home],
               "online": online, "command": command}
        args = ["unshare", "--mount", "--ipc", "--uts", "--pid", "--fork", "--kill-child"] + (
            [] if online else ["--net"]) + [sys.executable, "-I", "-c", ENTER, json.dumps(box)]
        log = tempfile.TemporaryFile()
        proc = subprocess.Popen(args, cwd=self.repo, env=env, stdin=subprocess.DEVNULL,
                                stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        code = self._wait(proc, timeout)
        size = log.seek(0, os.SEEK_END)
        log.seek(0)
        if size <= OUTPUT_LIMIT:
            text = log.read().decode("utf-8", "replace")
        else:  # the start and the end say the most: what ran, and how it finished
            text = log.read(OUTPUT_LIMIT // 3).decode("utf-8", "replace")
            log.seek(-(OUTPUT_LIMIT * 2 // 3), os.SEEK_END)
            text += "\n... output cut ...\n" + log.read().decode("utf-8", "replace")
        log.close()
        return code, text

    def _wait(self, proc, timeout):
        """The exit code, or 124 when time ran out. Ends the review when the box fills the disk."""
        end = time.monotonic() + timeout
        code = None
        while code is None:
            try:
                code = proc.wait(timeout=max(0, min(1, end - time.monotonic())))
            except subprocess.TimeoutExpired:
                pass
            full = self.free - shutil.disk_usage(self.dir).free > DISK_LIMIT
            if code is None and (full or time.monotonic() >= end):
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
                code = 124
            if full:
                raise SandboxError("the code under review filled the disk, so the review stopped")
        return code

    def close(self):
        shutil.rmtree(self.dir, ignore_errors=True)

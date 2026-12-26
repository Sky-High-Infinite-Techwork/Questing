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
import urllib.request

NOBODY = 65534
OUTPUT_LIMIT = 12_000
GIT = ["git", "-c", "core.hooksPath=/dev/null"]
PRISMA = "https://binaries.prisma.sh/all_commits/%s/debian-openssl-3.0.x/schema-engine.gz"
# The only parts of this machine the box can see, all read-only. Everything else is not there at all.
SYSTEM = ("/usr", "/etc/alternatives", "/etc/group", "/etc/hosts", "/etc/ld.so.cache", "/etc/localtime",
          "/etc/nsswitch.conf", "/etc/passwd", "/etc/ssl")
DEVICES = ("/dev/full", "/dev/null", "/dev/random", "/dev/urandom", "/dev/zero")
# Runs as root inside the new spaces. It builds an empty root, adds the parts above and the checkout, moves in,
# turns on a private localhost so tests can use local ports, then drops root before the command starts.
ENTER = """
import fcntl, json, os, socket, struct, subprocess, sys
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
    mount("-t", "tmpfs", "-o", "mode=1777", "tmpfs", root + path)
os.mkdir(root + "/proc")
mount("-t", "proc", "proc", root + "/proc")
if not box["online"]:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    flags = struct.unpack("16sh", fcntl.ioctl(s, 0x8913, struct.pack("16sh", b"lo", 0)))[1]
    fcntl.ioctl(s, 0x8914, struct.pack("16sh", b"lo", flags | 1))
    s.close()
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


def split_diff(text):
    """One entry per changed file: {path: diff text}."""
    parts = {}
    for chunk in re.split(r"(?m)^(?=diff --git )", text):
        m = re.match(r"diff --git a/.* b/(.*)\n", chunk)
        if m:
            parts[m.group(1)] = chunk
    return parts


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
        self.root = os.path.join(self.dir, "root")
        os.mkdir(self.home)
        os.mkdir(self.root)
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
        return list(SYSTEM) + ([os.path.dirname(os.path.dirname(os.path.realpath(node)))] if node else [])

    def _git(self, *args):
        done = subprocess.run(GIT + ["-C", self.repo] + list(args), capture_output=True, text=True, errors="replace")
        if done.returncode:
            raise SandboxError("git %s failed: %s" % (args[0], done.stderr.strip()[:300]))
        return done.stdout

    def _checkout(self, url, head, base):
        os.mkdir(self.repo)
        self._git("init", "-q")
        self._git("fetch", "-q", "--no-tags", url, head, base)
        self._git("checkout", "-q", "--detach", head)
        merge_base = self._git("merge-base", base, head).strip()
        self.diffs = split_diff(self._git("-c", "core.quotePath=false", "diff", "--no-renames", "--no-ext-diff",
                                          "--no-textconv", merge_base, head))
        self.stat = self._git("diff", "--no-renames", "--stat=200", merge_base, head)
        self._git("update-ref", "refs/heads/review-base", merge_base)

    def _give_away(self):
        subprocess.run(["chown", "-R", "-h", "%d:%d" % (NOBODY, NOBODY), self.repo, self.home], check=True)

    def install(self):
        """Install locked packages. Downloads run no package code; package scripts then run inside the box."""
        if not os.path.exists(os.path.join(self.repo, "package-lock.json")):
            return "No packages to install."
        code, out = self.run("npm ci --ignore-scripts --no-audit --no-fund", 600, online=True)
        if code:
            return "npm ci failed:\n" + out[-2000:]
        try:
            engine = prisma_engine(self.repo, self.home)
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
                env["NODE_EXTRA_CA_CERTS"] = shutil.copy(os.environ["NODE_EXTRA_CA_CERTS"], self.home)
                os.chmod(env["NODE_EXTRA_CA_CERTS"], 0o644)
        box = {"root": self.root, "system": system, "devices": list(DEVICES), "work": [self.repo, self.home],
               "online": online, "command": command}
        args = ["unshare", "--mount", "--ipc", "--uts", "--pid", "--fork", "--kill-child"] + (
            [] if online else ["--net"]) + [sys.executable, "-I", "-c", ENTER, json.dumps(box)]
        log = tempfile.TemporaryFile()
        proc = subprocess.Popen(args, cwd=self.repo, env=env, stdin=subprocess.DEVNULL,
                                stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            code = proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
            code = 124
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

    def close(self):
        shutil.rmtree(self.dir, ignore_errors=True)

"""Owns the locked box a review runs in: a throwaway checkout, and commands with no network, keys or login.

Commands run as the "nobody" user, in their own network and process space, with a clean environment.
So code under review, or a model that was tricked by it, cannot reach the internet, a GitHub login or this repo.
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
# Runs as root inside the new spaces. It covers folders that hold other work with empty ones, turns on a private
# localhost so tests can use local ports, then drops root before the command starts.
ENTER = """
import fcntl, os, socket, struct, subprocess, sys
for private in ("/home", "/mnt", "/run", "/tmp"):
    if os.path.isdir(private):
        subprocess.run(["mount", "-t", "tmpfs", "-o", "mode=1777", "tmpfs", private], check=True)
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
flags = struct.unpack("16sh", fcntl.ioctl(s, 0x8913, struct.pack("16sh", b"lo", 0)))[1]
fcntl.ioctl(s, 0x8914, struct.pack("16sh", b"lo", flags | 1))
s.close()
os.execvp("setpriv", ["setpriv", "--reuid=65534", "--regid=65534", "--clear-groups", "--no-new-privs",
                      "--inh-caps=-all", "--bounding-set=-all", "bash", "-c", sys.argv[1]])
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
    url = "https://binaries.prisma.sh/all_commits/%s/debian-openssl-3.0.x/schema-engine.gz" % commit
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
        os.mkdir(self.home)
        try:
            self._checkout(url, head, base)
            self._give_away()
            code, out = self.run("id -u; find /root /home /mnt -mindepth 1 2>/dev/null; "
                                 "timeout 3 bash -c 'echo > /dev/tcp/1.1.1.1/443' 2>/dev/null && echo online; true", 20)
            if code != 0 or out.strip() != str(NOBODY):
                raise SandboxError("the locked box did not hold, so nothing was run")
        except BaseException:
            self.close()
            raise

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
        env = {k: v for k, v in os.environ.items()
               if k.lower() in ("https_proxy", "http_proxy", "no_proxy", "node_extra_ca_certs", "ssl_cert_file")}
        env.update(self.env)
        done = subprocess.run(["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=self.repo, env=env,
                              capture_output=True, text=True, errors="replace", timeout=600)
        self._give_away()
        if done.returncode:
            return "npm ci failed:\n" + done.stderr[-2000:]
        try:
            engine = prisma_engine(self.repo, self.dir)
        except (OSError, ValueError, KeyError) as err:
            return "npm ci passed, but the Prisma engine could not be downloaded (%s)." % type(err).__name__
        if engine:
            self.env["PRISMA_SCHEMA_ENGINE_BINARY"] = engine
        code, out = self.run("npm rebuild", 300)
        return "npm ci passed. npm rebuild, with no network, ended with exit code %d.\n%s" % (code, out[-1000:])

    def run(self, command, timeout=300):
        """(exit code, output) of one command in the box. Everything it started is gone when this returns."""
        args = ["unshare", "--net", "--ipc", "--pid", "--fork", "--kill-child", "--mount-proc",
                sys.executable, "-I", "-c", ENTER, command]
        log = tempfile.TemporaryFile()
        proc = subprocess.Popen(args, cwd=self.repo, env=self.env, stdin=subprocess.DEVNULL,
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

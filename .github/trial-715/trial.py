"""Temporary, for 715. Opens sign-up again and again, types one made-up name, and counts lost letters."""
import re, subprocess, sys, time, threading

mode, apk, rounds = sys.argv[1], sys.argv[2], int(sys.argv[3])
APP = sys.argv[4]


def sh(*a, check=False):
    r = subprocess.run(["adb", *a], capture_output=True, text=True, errors="replace")
    if check and r.returncode: raise SystemExit(r.stdout + r.stderr)
    return r.stdout + r.stderr


def dump():
    for _ in range(4):
        out = sh("exec-out", "uiautomator", "dump", "/dev/tty")
        if "<hierarchy" in out: return out
        time.sleep(1)
    return ""


def find(xml, words):
    for node in re.findall(r"<node [^>]*>", xml):
        if f'text="{words}"' in node or f'content-desc="{words}"' in node:
            x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
            return (x1 + x2) // 2, (y1 + y2) // 2


def boxes(xml):
    return [re.search(r'text="([^"]*)"', n).group(1) for n in re.findall(r"<node [^>]*>", xml) if "EditText" in n]


def tap(at): sh("shell", "input", "tap", str(at[0]), str(at[1]))


sh("root"); time.sleep(3); sh("wait-for-device")
for n in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
    sh("shell", "settings", "put", "global", n, "0")
sh("install", "-r", apk, check=True)
ime = sh("shell", "settings", "get", "secure", "default_input_method").split("/")[0].strip()
print("keyboard:", ime, sh("shell", "dumpsys", "package", ime).split("versionName=")[1].split()[0], flush=True)


def opened():
    sh("shell", "am", "force-stop", APP)
    sh("shell", "monkey", "-p", APP, "-c", "android.intent.category.LAUNCHER", "1")


def welcome():
    opened(); time.sleep(5)
    sh("shell", "input", "swipe", "500", "1400", "500", "300", "200"); time.sleep(1.5)


for _ in range(5):
    time.sleep(8); welcome()
    start = find(dump(), "Get started")
    if start: break
print("Get started is at", start, flush=True)
if not start:
    print(dump()[:6000]); raise SystemExit(1)


def pid(name): return sh("shell", "pidof", name).strip().split(" ")[0]


def short(lines):
    """Keeps the frames that say who asked, and drops the phone's own message loop."""
    keep = [l.rstrip() for _, l in lines if "Breakpoint" in l or "Unable" in l or "Deferr" in l or (re.match(r"\s*(main\[1\])?\s+\[\d+\]", l) and not re.search(r"Handler|Looper|ActivityThread|Zygote|RuntimeInit|reflect|PerformanceTracer|Choreographer", l))]
    return "\n".join(keep)[:40000]


if mode == "who":
    tap(start); time.sleep(3)
    xml = dump(); last = find(xml, "Last name"); print(boxes(xml), last)
    for r in range(rounds):
        welcome()
        p = pid(APP)
        sh("forward", "tcp:8700", f"jdwp:{p}")
        j = subprocess.Popen(["jdb", "-attach", "localhost:8700"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        out = []
        threading.Thread(target=lambda: [out.append((time.time(), l)) for l in j.stdout], daemon=True).start()
        def say(w): j.stdin.write(w + "\n"); j.stdin.flush()
        time.sleep(3)
        say("stop in android.view.inputmethod.RemoteInputConnectionImpl.scheduleInvalidateInput()")
        time.sleep(1)
        say("stop in android.view.inputmethod.RemoteInputConnectionImpl.scheduleInvalidateInput(boolean)")
        time.sleep(2)
        def pump(seconds):
            end, seen = time.time() + seconds, len(out)
            while time.time() < end:
                time.sleep(0.15)
                if any("Breakpoint hit" in l for _, l in out[seen:]):
                    seen = len(out); say("where"); time.sleep(0.5); say("cont")
        print("".join(l for _, l in out)[-1500:])
        sh("logcat", "-c")
        print(f"##### round {r}: open sign-up", flush=True); mark = len(out)
        tap(start); pump(20)
        print(short(out[mark:]), flush=True)
        print(f"##### round {r}: tap Last name", flush=True); mark = len(out)
        if last: tap(last); pump(15)
        print(short(out[mark:]), flush=True)
        print("\n".join(l for l in sh("logcat", "-d").split("\n") if "Session id" in l)[:3000])
        j.kill()
    raise SystemExit

load = []
if "load" in mode:
    for _ in range(12): load.append(subprocess.Popen(["adb", "shell", "while true; do :; done"]))
lost = bad = 0
for r in range(rounds):
    welcome()
    sh("logcat", "-c")
    if "cold" in mode: sh("shell", "am", "force-stop", ime); time.sleep(0.2)
    if "pause" in mode:
        p = pid(ime)
        sh("shell", f"kill -STOP {p}; input tap {start[0]} {start[1]}; sleep 0.8; kill -CONT {p}")
    else: tap(start)
    time.sleep(4)
    if "check" in mode:
        m = subprocess.run(["maestro", "test", "-e", "NAME=Robin", "-e", f"APP_ID={APP}", ".maestro/type-name.yaml"], capture_output=True, text=True)
        print(f"{mode} {r}: the taps", "PASSED" if m.returncode == 0 else "FAILED", flush=True)
        if r < 2: print(m.stdout[-1500:], m.stderr[-500:], flush=True)
        if r < 4:
            h = subprocess.run(["maestro", "hierarchy"], capture_output=True, text=True).stdout
            lines = h.split("\n")
            for i, l in enumerate(lines):
                if "Robin" in l: print("SEEN", " ".join(x.strip() for x in lines[max(0, i - 5):i + 14]), flush=True)
    else: sh("shell", "input", "text", "Robin"); time.sleep(1.5)
    log = sh("logcat", "-d")
    drops = len(re.findall(r"Session id mismatch.*commitText", log))
    other = len(re.findall(r"Session id mismatch", log)) - drops
    xml = dump(); got = boxes(xml)
    empty = not any("Robin" in g for g in got)
    lost += empty; bad += drops > 0
    print(f"{mode} {r}: box {got[:1]} dropped {drops} other mismatches {other}", flush=True)
    if (empty and lost <= 2) or r == 0:
        print("\n".join(l[:260] for l in log.split("\n") if re.search(r"RemoteInputConn|InputMethodManager|ImeTracker|GoogleInputMethodService|onStartInput|InsetsController|START u0", l))[-5000:], flush=True)
for p in load: p.kill()
print(f"RESULT {mode}: {lost} empty and {bad} with dropped letters, of {rounds}")

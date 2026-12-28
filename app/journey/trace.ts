// Trial for issue 427 only, never merged. Notes what the app felt and sent, and tells the run a moment
// later over the phone's older network path, so it doesn't touch the send being watched.
const waiting: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function later(ms: number) {
  timer ??= setTimeout(flush, ms);
}

function flush() {
  timer = undefined;
  const sending = waiting.length;
  if (sending === 0) return;
  const ask = new XMLHttpRequest();
  ask.timeout = 5000;
  ask.onloadend = () => {
    if (ask.status === 204) waiting.splice(0, sending);
    if (waiting.length > 0) later(2000);
  };
  ask.open("POST", "http://localhost:4311/trace");
  ask.send(waiting.join("\n"));
}

/** `what` holds no names, numbers or codes. */
export function note(what: string): void {
  if (process.env.EXPO_PUBLIC_QUESTING_JOURNEY !== "1") return;
  waiting.push(`${new Date().toISOString()} ${what}`);
  later(1500);
}

// Ends on the server the sign-ins that are over on this phone. Someone may sign out with no signal,
// and this tells the server later, whoever is signed in by then.
import { readKeysToEnd, removeKeyToEnd } from "../store/end-keys";
import { longer, type Pause } from "./pauses";

interface Ending {
  /** When the app starts, at each good moment (`onGoodMoment`), and after each sign-out. */
  readonly tryNow: () => void;
}

/**
 * `endSignIn` sends one end key to Sign out, with no sign-in attached. It says true once the server
 * answered for that key, and false when it must be asked again.
 */
export function createEnding(endSignIn: (key: string) => Promise<boolean>): Ending {
  let isEnding = false;
  let isAskedAgain = false;
  /** Asked after the wait, because it can change during one. */
  const mustRunAgain = () => isAskedAgain;
  let pause: Pause | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function endAll(): Promise<boolean> {
    try {
      for (const key of await readKeysToEnd()) {
        if (!(await endSignIn(key))) return false;
        await removeKeyToEnd(key);
      }
      return true;
    } catch {
      return false; // The phone's secure store can fail for a moment. The keys are still there.
    }
  }

  async function run(): Promise<void> {
    clearTimeout(timer);
    isEnding = true;
    isAskedAgain = false;
    const isDone = await endAll();
    isEnding = false;
    if (mustRunAgain()) {
      void run(); // Someone may have signed out after the keys were read.
      return;
    }
    pause = isDone ? null : longer(pause);
    if (pause) timer = setTimeout(() => void run(), pause.until - Date.now());
  }

  return {
    tryNow: () => {
      pause = null;
      if (isEnding) isAskedAgain = true;
      else void run();
    },
  };
}

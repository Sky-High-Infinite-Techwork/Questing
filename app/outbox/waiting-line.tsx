// The line on a waiting thing, joined to the outbox: it shows where the thing stands, and its buttons
// do what they say.
import { type Sending, SendingLine } from "../ui/sending-line";
import { useToast } from "../ui/toast";
import { words } from "../ui/words";
import type { Outbox } from "./outbox";
import type { Waiting } from "./states";
import { useOutbox } from "./use-outbox";

interface Props {
  waiting: Waiting;
  /** Opens the thing so the person can change it. Save it with `change`. */
  onFix?: () => void;
  /** Goes to the thing this one waits for. */
  onOpenFirst: (id: number) => void;
}

/** What to say when a button didn't do what the person asked. Null when it did. */
const problems: Record<Awaited<ReturnType<Outbox["remove"] | Outbox["retry"]>>, string | null> = {
  saved: null,
  removed: null,
  "too late": words.alreadySent,
  "no signal": words.needsSignal,
  full: words.phoneFull,
  failed: words.actionFailed,
};

export function WaitingLine({ waiting, onFix, onOpenFirst }: Props) {
  const outbox = useOutbox();
  const showToast = useToast();

  const tell = async (result: ReturnType<Outbox["remove"] | Outbox["retry"]>) => {
    const answer = await result;
    const isUnchecked = ["unchecked", "needs yes"].includes(waiting.state.at);
    const problem =
      isUnchecked && answer === "no signal" ? words.notChangedNoSignal : problems[answer];
    if (problem) showToast(problem, "heads up");
  };
  const buttons = {
    onRetry: () => void tell(outbox.retry(waiting.id)),
    onRemove: () => void tell(outbox.remove(waiting.id)),
  };
  const sending = describe();
  return sending && <SendingLine sending={sending} />;

  /** Null once it went through, because then it looks like anything else. */
  function describe(): Sending | null {
    const { state } = waiting;
    switch (state.at) {
      case "sent":
        return null;
      case "waiting":
        return { at: "waiting", own: waiting.words.waiting };
      case "held":
        return {
          at: "behind",
          first: firstOf(state.first),
          onOpenFirst: () => {
            onOpenFirst(state.first.id);
          },
        };
      case "unchecked":
      case "needs yes":
        return { at: state.at, ...(onFix && { onChange: onFix }), onRemove: buttons.onRemove };
      case "failed":
        return { at: "failed", ...buttons };
      case "refused":
        return { at: "refused", reason: state.reason, ...(onFix && { onFix }), ...buttons };
      case "asking":
        return {
          at: "late",
          since: waiting.since,
          onSend: buttons.onRetry,
          onRemove: buttons.onRemove,
        };
      default:
        return state;
    }
  }
}

type Held = Extract<Waiting["state"], { at: "held" }>;

function firstOf({ isRefused, unchecked, name }: Held["first"]) {
  if (isRefused) return "refused";
  return unchecked ? "unchecked" : { name };
}

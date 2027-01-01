// The sheet where a person tells their side of a pause, or sends the one appeal for a closed account.
// It needs a signal. What they typed stays on the phone until it is sent.
import { useEffect, useState } from "react";
import { z } from "zod";

import { useReads } from "../../../data/use-read";
import { useAction } from "../../../outbox/use-action";
import { useKept } from "../../../store/use-kept";
import { Button } from "../../../ui/button";
import { Field } from "../../../ui/field";
import { Sheet } from "../../../ui/sheet";
import { useToast } from "../../../ui/toast";
import { words } from "../../../ui/words";

const LONGEST = 1000;
/** The same as the contract asks for. */
const SHORTEST = 10;
const kept = { days: 30, schema: z.string() };

const says = {
  paused: { title: "Your side", about: "Tell us what happened, in your own words." },
  closed: {
    title: "Appeal this",
    about: "You get one appeal, so include everything that matters.",
  },
};

/** The server's last word on it, so trying again can't help. */
const isSettled: ReadonlySet<string> = new Set([
  "not_paused",
  "already_sent",
  "not_closed",
  "already_appealed",
  "account_closed",
]);

interface Props {
  standing: "paused" | "closed";
  /** When the pause or the closing began. The words typed for it are kept under this. */
  startedAt: string;
  /** The server already has it. */
  isSent: boolean;
  hasSignal: boolean;
  isOpen: boolean;
  onClose: () => void;
}

/** Keep it on the page while it is closed, so it can slide away. */
export function YourSide({ standing, startedAt, isSent, hasSignal, isOpen, onClose }: Props) {
  const { refresh } = useReads();
  const showToast = useToast();
  const send = useAction(standing === "paused" ? "tellYourSide" : "appealClosing");
  const saved = useKept(`accounts.standing.${startedAt}`, kept);
  const { save } = saved;
  /** Null until the person types. */
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string>();
  const onPhone = saved.status === "ready" ? saved.value : null;
  const text = typed ?? onPhone ?? "";

  // An answer that got lost can still show up as sent the next time the page loads.
  useEffect(() => {
    if (isSent && onPhone !== null) void save(null);
  }, [isSent, onPhone, save]);

  const type = (next: string) => {
    setTyped(next);
    setProblem(undefined);
    void save(next === "" ? null : next).then((result) => {
      if (result === "full") setProblem(words.phoneFull);
    });
  };

  const sendIt = async () => {
    const said = text.trim();
    if (said.length < SHORTEST) {
      setProblem("Tell us a little more first");
      return;
    }
    if (!hasSignal) {
      setProblem(words.needsSignal);
      return;
    }
    setProblem(undefined);
    const answer = await send.run({ words: said });
    if (answer.ok) {
      setTyped(null);
      void save(null);
      onClose();
      showToast("Sent");
    } else if (isSettled.has(answer.code)) {
      onClose();
      showToast(answer.message, "heads up");
    } else {
      // With no answer it may have gone through. The next try is the same request, so it counts once.
      setProblem(answer.code === "no_signal" ? words.mayHaveSent : answer.message);
    }
    void refresh(["loadMyStanding", "loadMyAccount"]);
  };

  return (
    <Sheet isOpen={isOpen && !isSent} onClose={onClose} {...says[standing]}>
      <Field
        label="What happened"
        value={text}
        onChangeText={type}
        placeholder="Dates, names and what was agreed help most"
        multiline
        maxLength={LONGEST}
        problem={problem}
      />
      <Button
        label="Send"
        isReady={hasSignal}
        isBusy={send.isSending}
        onPress={() => void sendIt()}
        {...(!hasSignal && { note: words.needsSignal })}
      />
    </Sheet>
  );
}

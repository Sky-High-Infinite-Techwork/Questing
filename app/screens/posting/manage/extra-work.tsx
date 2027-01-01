// Extra work on a booked quest: asking for it, waiting for the worker's answer, and what to do with
// a no.
import { extraWorkLimits, isWholeDollarsWithin } from "@questing/shared/posting-limits";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { z } from "zod";

import { useReads } from "../../../data/use-read";
import { useAction } from "../../../outbox/use-action";
import { useWaiting } from "../../../outbox/use-outbox";
import { useKept } from "../../../store/use-kept";
import { Button } from "../../../ui/button";
import { Field } from "../../../ui/field";
import { Sheet } from "../../../ui/sheet";
import { useToast } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { Amount } from "../form/amount";
import type { ExtraJob } from "../form/extra-job-facts";
import { Card } from "./card";
import { Problem } from "./edit-sheet";
import type { MyPost } from "./places";
import { extraWords } from "./terms";

interface Props {
  post: MyPost;
  who: string;
  isOnline: boolean;
  onPostAsNew: (extra: ExtraJob) => void;
}

/** Asking is only for a job that is still going. An answer stays until it is dealt with. */
export function ExtraWork({
  post,
  who,
  isOnline,
  onPostAsNew,
  canAsk,
}: Props & { canAsk: boolean }) {
  const isPending = post.extraWork.some(({ status }) => status === "pending");
  const denied = useDenied(post);
  // A new sheet for each ask. What they typed stays if they close it before sending.
  const [sent, setSent] = useState(0);
  const [isAsking, setIsAsking] = useState(false);
  const { quest } = post;
  return (
    <>
      {post.extraWork
        .filter(({ status }) => status === "pending")
        .map((extra) => (
          <Card
            key={extra.extraWorkId}
            title="Extra work sent"
            color="help"
            icon="clock"
            lines={[extraWords(extra)]}
            about={`Waiting on ${who}.`}
          />
        ))}
      {denied.shown.map((extra) => (
        <Card
          key={extra.extraWorkId}
          title={`${who} said no to the extra work`}
          color="danger"
          icon="no"
          lines={[extraWords(extra)]}
          about="Post it as its own quest so someone else can take it."
        >
          <View style={styles.buttons}>
            <Button
              label="Not now"
              kind="plain"
              size="small"
              onPress={() => {
                denied.hide(extra.extraWorkId);
              }}
            />
            <Button
              label="Post as a new quest"
              kind="second"
              size="small"
              onPress={() => {
                onPostAsNew({
                  extraWorkId: extra.extraWorkId,
                  description: extra.description,
                  addedPayCents: extra.addedPayCents,
                  kind: quest.kind,
                  jobType: quest.jobType,
                  place: quest.place,
                });
              }}
            />
          </View>
        </Card>
      ))}
      {canAsk && !isPending && (
        <Button
          label="Add extra work"
          kind="second"
          onPress={() => {
            setIsAsking(true);
          }}
        />
      )}
      <AskSheet
        key={sent}
        questId={post.questId}
        isPaid={quest.kind === "paid"}
        who={who}
        isOnline={isOnline}
        isOpen={isAsking && canAsk}
        onClose={() => {
          setIsAsking(false);
        }}
        onSent={() => {
          setIsAsking(false);
          setSent(sent + 1);
        }}
      />
    </>
  );
}

/** One short list for the whole app, so old ids can't pile up. */
const MOST_HIDDEN = 50;
const hiddenIds = z.array(z.string()).max(MOST_HIDDEN);

/** The ones still to deal with: not put away on this phone, and not already on their way as a quest. */
function useDenied({ extraWork }: MyPost) {
  const kept = useKept("posting.hidden-extra-work", { days: 90, schema: hiddenIds });
  const posting = useWaiting({ action: "postQuest" });
  const hidden = kept.status === "ready" ? (kept.value ?? []) : [];
  const isPosting = (extraWorkId: string) =>
    posting.some(
      ({ input }) => fromExtraWork.safeParse(input).data?.fromExtraWorkId === extraWorkId,
    );
  return {
    // Nothing shows until the phone has read the list, so a hidden one never flashes by.
    shown:
      kept.status === "opening"
        ? []
        : extraWork.filter(
            ({ status, extraWorkId }) =>
              status === "denied" && !hidden.includes(extraWorkId) && !isPosting(extraWorkId),
          ),
    hide(extraWorkId: string) {
      void kept.save([extraWorkId, ...hidden].slice(0, MOST_HIDDEN));
    },
  };
}

const fromExtraWork = z.object({ fromExtraWorkId: z.string().nullable() });

interface AskProps extends Pick<Props, "who" | "isOnline"> {
  questId: string;
  isPaid: boolean;
  isOpen: boolean;
  onClose: () => void;
  onSent: () => void;
}

function AskSheet({ questId, isPaid, who, isOnline, isOpen, onClose, onSent }: AskProps) {
  const { refresh } = useReads();
  const { run, isSending } = useAction("addExtraWork");
  const toast = useToast();
  const [text, setText] = useState("");
  const [pay, setPay] = useState("20");
  const [hasTried, setHasTried] = useState(false);
  const [problem, setProblem] = useState("");
  const description = text.trim();
  const addedPayCents = isPaid ? Number(pay) * 100 : 0;
  const isPayFine =
    !isPaid || (/^\d+$/.test(pay) && isWholeDollarsWithin(addedPayCents, extraWorkLimits));

  async function send() {
    setHasTried(true);
    setProblem("");
    if (!description || !isPayFine) return;
    const result = await run({ questId, description, addedPayCents });
    if (result.ok || result.code !== "no_signal")
      // Either it was sent, or what this phone showed was out of date.
      void refresh(["loadMyPost", "listMyPosts"]);
    if (result.ok) {
      toast(`Sent to ${who}`);
      onSent();
      return;
    }
    setProblem(result.code === "no_signal" ? words.actionFailed : result.message);
  }

  return (
    <Sheet
      isOpen={isOpen}
      title="Add extra work"
      about={`${who} can say yes or no. If they say no, you can post it as its own quest.`}
      onClose={() => {
        // What went wrong shows here, so it stays until there is an answer.
        if (!isSending) onClose();
      }}
    >
      <View style={styles.fields}>
        <Field
          label="What else needs doing"
          placeholder="Also stack the kindling by the back door"
          multiline
          maxLength={1000}
          value={text}
          onChangeText={(next) => {
            setProblem("");
            setText(next);
          }}
          problem={hasTried && !description ? "Say what the extra work is" : undefined}
        />
        {isPaid && (
          <Amount
            what="added pay"
            label="Added pay"
            start="+$"
            value={pay}
            onChange={(next) => {
              setProblem("");
              setPay(next);
            }}
            least={extraWorkLimits.least / 100}
            step={5}
            problem={isPayFine ? undefined : "Extra work starts at $5 and goes up to $99,999."}
          />
        )}
        <Card
          title="The agreed job doesn’t change."
          color="accentText"
          icon="lock"
          about={`This is added on top only if ${who} says yes.`}
        />
        <Problem words={problem} />
        <Button
          label={`Send to ${who}`}
          isReady={description !== "" && isPayFine}
          isBusy={isSending}
          onPress={() => void send()}
          {...(!isOnline && { note: words.needsSignal })}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 4 },
  fields: { gap: 14 },
});

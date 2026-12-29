// A post that is still on this phone, as a card: where it stands, and what the person can do about it.
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useRead } from "../../data/use-read";
import type { Waiting } from "../../outbox/states";
import { ChoiceButton } from "./choice-button";
import { PostFrame } from "./post-card";
import { describeWaiting, waitingStanding } from "./waiting-post";

interface Props {
  waiting: Waiting;
  now: Date;
  /** Opens its sheet, with Change and Delete. */
  onOpen: () => void;
  onChange: () => void;
  onRetry: () => void;
  /** Asks first. */
  onDelete: () => void;
  onVerifyId: () => void;
}

export function WaitingCard({ waiting, now, onOpen, ...props }: Props) {
  const { title, about, jobType } = describeWaiting(waiting, now);
  const { at } = waiting.state;
  const open =
    at === "sent"
      ? undefined
      : at === "refused"
        ? { label: `Fix ${title}`, onPress: props.onChange }
        : { label: `Open ${title}`, onPress: onOpen };
  return (
    <PostFrame
      title={title}
      about={about}
      jobType={jobType}
      standing={waitingStanding(waiting, now)}
      {...(open && { open })}
      {...((at === "waiting" || at === "held") && {
        action: { label: "Change", about: `Change or delete ${title}`, onPress: onOpen },
      })}
    >
      {at === "refused" && <RefusedChoices title={title} {...props} />}
      {at === "failed" && (
        <Choices>
          <ChoiceButton label="Try again" about={title} kind="main" onPress={props.onRetry} />
          <ChoiceButton label="Delete" about={title} kind="danger" onPress={props.onDelete} />
        </Choices>
      )}
      {at === "asking" && (
        <Choices>
          <ChoiceButton label="Send it" about={title} kind="main" onPress={props.onRetry} />
          <ChoiceButton label="Change" about={title} onPress={props.onChange} />
          <ChoiceButton label="Delete" about={title} kind="danger" onPress={props.onDelete} />
        </Choices>
      )}
    </PostFrame>
  );
}

type RefusedProps = Pick<Props, "onChange" | "onRetry" | "onDelete" | "onVerifyId"> & {
  title: string;
};

/** Nothing on the post itself can fix a missing ID check, so then the way to that takes Fix's place. */
function RefusedChoices({ title, onChange, onRetry, onDelete, onVerifyId }: RefusedProps) {
  const account = useRead("loadMyAccount", {});
  const needsId = account.status === "ready" && !account.data.isIdVerified;
  return (
    <Choices>
      {needsId ? (
        <ChoiceButton label="Verify ID" kind="main" onPress={onVerifyId} />
      ) : (
        <ChoiceButton label="Fix" about={title} kind="main" onPress={onChange} />
      )}
      <ChoiceButton label="Try again" about={title} onPress={onRetry} />
      <ChoiceButton label="Delete" about={title} kind="danger" onPress={onDelete} />
    </Choices>
  );
}

const Choices = ({ children }: { children: ReactNode }) => (
  <View style={styles.choices}>{children}</View>
);

const styles = StyleSheet.create({
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});

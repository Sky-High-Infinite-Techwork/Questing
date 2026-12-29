// The sheet on a post that is still on this phone: Change, or Delete, which asks once.
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Waiting } from "../../outbox/states";
import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Button } from "../../ui/button";
import { Icon } from "../../ui/icon";
import { Sheet } from "../../ui/sheet";
import { words } from "../../ui/words";
import { checkingWords, describeWaiting, isOnItsWay, waitingStanding } from "./waiting-post";

interface OpenSheet {
  waiting: Waiting;
  /** True once the person tapped Delete, so it asks. */
  isDeleting: boolean;
}

interface Props {
  /** Null while it is closed. */
  open: OpenSheet | null;
  now: Date;
  onChange: () => void;
  /** Delete was tapped. Ask. */
  onAsk: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function WaitingSheet({ open, now, onClose, ...actions }: Props) {
  // What it showed last stays on it while it slides away.
  const [last, setLast] = useState(open);
  if (open && open !== last) setLast(open);
  const shown = open ?? last;
  if (!shown) return null;

  const { waiting, isDeleting } = shown;
  const { title, about } = describeWaiting(waiting, now);
  const isStuck = isOnItsWay(waiting);
  const isAsking = isDeleting && !isStuck;
  return (
    <Sheet
      isOpen={open !== null}
      onClose={onClose}
      title={isAsking ? "Delete this quest?" : title}
      about={isAsking ? `${title}. ${goneWords(waiting)}` : about}
    >
      {isAsking ? (
        <>
          <Button label="Keep it" kind="second" onPress={onClose} />
          <Button label="Delete" kind="danger" onPress={actions.onDelete} />
        </>
      ) : (
        <>
          <Note>{isStuck ? checkingWords : noteWords(waiting, now)}</Note>
          <Button label="Change" kind="second" isBusy={isStuck} onPress={actions.onChange} />
          <Button label="Delete" kind="danger" isBusy={isStuck} onPress={actions.onAsk} />
          <Button label="Close" kind="plain" onPress={onClose} />
        </>
      )}
    </Sheet>
  );
}

/** One the server slipped on may be posted after all. */
const goneWords = ({ state }: Waiting) =>
  state.at === "failed"
    ? "If it hasn’t posted yet, nobody will see it."
    : "It hasn’t been posted, so nobody has seen it.";

function noteWords(waiting: Waiting, now: Date): string {
  const { at } = waiting.state;
  return at === "waiting" || at === "held"
    ? `${words.waiting} It posts by itself when you’re back online.`
    : waitingStanding(waiting, now).words;
}

function Note({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <View accessible style={[styles.note, { backgroundColor: colors.helpSoft }]}>
      <Icon name="clock" color={colors.help} size={16} />
      <Text kind="small" weight="bold" color="help" style={styles.words}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  note: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  words: { flex: 1 },
});

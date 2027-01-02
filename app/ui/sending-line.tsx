// The line on a thing that is saved on this phone and has not gone out yet: where it stands, and
// what the person can do about it. The outbox decides which one. This only draws it.
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";

import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { useAnnounce } from "./announce";
import { Button } from "./button";
import { Icon, type IconName } from "./icon";
import { sinceWords, words } from "./words";

export type Sending =
  /** `own` is for one that someone else depends on: "Waiting to send. Not applied yet." */
  | { at: "waiting"; own?: string | undefined }
  | { at: "sending" }
  /** Something before it on the same quest has not gone. A tap goes to that thing. */
  | { at: "behind"; first: { name: string } | "refused" | "unchecked"; onOpenFirst: () => void }
  /** It was sent, and no answer came. */
  | { at: "unsure" }
  /**
   * Our check on words and photos can't answer now, or it waits for the person's yes to that check.
   * Nothing is wrong with the thing itself.
   */
  | { at: "unchecked" | "needs yes"; onChange?: () => void; onRemove: () => void }
  /** The network or the server slipped. Nothing is wrong with the thing itself. */
  | { at: "failed"; onRetry: () => void; onRemove: () => void }
  /** The server said no. The reason is a whole sentence. */
  | {
      at: "refused";
      reason: string;
      onFix?: () => void;
      onRetry: () => void;
      onRemove: () => void;
    }
  /** It waited past its limit, so it asks first. */
  | { at: "late"; since: Date; onSend: () => void; onRemove: () => void };

export function SendingLine({ sending }: { sending: Sending }) {
  const { colors, textScale } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { icon, color, said } = describe(sending);
  useAnnounce(said);

  const line = (
    <View accessible={sending.at !== "behind"} accessibilityLiveRegion="polite" style={styles.line}>
      {/* As tall as the first line of words, so it stays beside it at any text size. */}
      <View style={[styles.icon, { height: 19 * textScale * fontScale }]}>
        <Icon name={icon} color={colors[color]} size={15} />
      </View>
      <Text kind="small" weight="semibold" color={color} style={styles.words}>
        {said}
      </Text>
    </View>
  );

  if (sending.at === "behind") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={said}
        onPress={sending.onOpenFirst}
        style={({ pressed }) => [styles.link, { opacity: pressed ? 0.85 : 1 }]}
      >
        {line}
      </Pressable>
    );
  }
  const buttons = choices(sending);
  if (buttons.length === 0) return line;
  return (
    <View style={styles.area}>
      {line}
      <View style={styles.buttons}>
        {buttons.map(({ label, onPress }, index) => (
          <Button
            key={label}
            label={label}
            kind={index === 0 ? "main" : label === "Remove" ? "plain" : "second"}
            size="small"
            onPress={onPress}
          />
        ))}
      </View>
    </View>
  );
}

interface Look {
  icon: IconName;
  color: "muted" | "ink" | "accentText" | "danger";
  said: string;
}

function describe(sending: Sending): Look {
  switch (sending.at) {
    case "waiting":
      return { icon: "clock", color: "muted", said: sending.own ?? words.waiting };
    case "sending":
      return { icon: "updating", color: "accentText", said: words.sending };
    case "behind":
      return {
        icon: "clock",
        color: "accentText",
        said: behindWords(sending.first),
      };
    case "unchecked":
    case "needs yes":
      return { icon: "clock", color: "accentText", said: notSignedOff };
    case "unsure":
      return { icon: "clock", color: "ink", said: words.mayHaveSent };
    case "failed":
      return { icon: "warning", color: "danger", said: words.sendFailed };
    case "refused":
      return { icon: "warning", color: "danger", said: `That didn’t send. ${sending.reason}` };
    case "late":
      return {
        icon: "clock",
        color: "ink",
        said: `This has been waiting since ${sinceWords(sending.since, new Date())}. Still want to send it?`,
      };
  }
}

// SIGN-OFF S17: the words for one that waits to be checked, for one that needs the person's yes
// first, and for one behind either of those.
const notSignedOff = "Waiting for sign-off";

function behindWords(first: Extract<Sending, { at: "behind" }>["first"]): string {
  if (first === "unchecked") return notSignedOff;
  if (first === "refused") return "Fix the one before this first.";
  return `Waiting for ${first.name} to send first.`;
}

function choices(sending: Sending): { label: string; onPress: () => void }[] {
  switch (sending.at) {
    case "failed":
      return [
        { label: "Try again", onPress: sending.onRetry },
        { label: "Remove", onPress: sending.onRemove },
      ];
    case "unchecked":
    case "needs yes":
      return [
        ...(sending.onChange ? [{ label: "Change", onPress: sending.onChange }] : []),
        { label: "Remove", onPress: sending.onRemove },
      ];
    case "refused":
      return [
        ...(sending.onFix ? [{ label: "Fix it", onPress: sending.onFix }] : []),
        { label: "Try again", onPress: sending.onRetry },
        { label: "Remove", onPress: sending.onRemove },
      ];
    case "late":
      return [
        { label: "Send it", onPress: sending.onSend },
        { label: "Remove", onPress: sending.onRemove },
      ];
    default:
      return [];
  }
}

const styles = StyleSheet.create({
  area: { gap: 10 },
  line: { flexDirection: "row", gap: 7 },
  icon: { justifyContent: "center" },
  words: { flexShrink: 1 },
  link: { minHeight: 44, justifyContent: "center" },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});

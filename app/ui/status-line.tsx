// The line at the top of a screen that says how its last update went: updating, no signal, or failed.
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Colors } from "../theme/colors";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { useAnnounce } from "./announce";
import { Icon, type IconName } from "./icon";
import { ageWords, words } from "./words";

type Status = "updating" | "noSignal" | "failed";

interface Props {
  /** Null while all is well. Then nothing shows. */
  status: Status | null;
  /** When what is on screen was saved. Its age shows with no signal and after a failed update. */
  savedAt?: Date;
  /** The screen's own words, where the design gives it some. */
  own?: string;
  /** Set where it sits on the valley picture instead of the plain background. */
  isOnSky?: boolean;
}

export function StatusLine({ status, ...rest }: Props) {
  return status && <Line status={status} {...rest} />;
}

const lines: Record<
  Status,
  { icon: IconName; words: string; color: "accentText" | "ink" | "danger" }
> = {
  updating: { icon: "updating", words: words.updating, color: "accentText" },
  noSignal: { icon: "noSignal", words: words.noSignal, color: "ink" },
  failed: { icon: "warning", words: words.updateFailed, color: "danger" },
};

function Line({ status, savedAt, own, isOnSky = false }: Props & { status: Status }) {
  const { colors } = useTheme();
  const isDated = savedAt !== undefined && status !== "updating";
  const { icon, words: usual, color } = lines[status];
  const main = own ?? usual;
  // The age is left out. It would be read out again each minute.
  useAnnounce(main);

  const onSky = isOnSky && { color: "#FFFFFF" };
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      style={[
        styles.line,
        isOnSky
          ? styles.sky
          : {
              backgroundColor: colors.surface,
              backgroundImage: `linear-gradient(${backs[status](colors)}, ${backs[status](colors)})`,
              borderWidth: 1,
              borderColor: colors.line,
            },
      ]}
    >
      <Icon name={icon} color={isOnSky ? "#FFFFFF" : colors[color]} size={16} />
      <View style={styles.words}>
        <Text kind="small" weight="semibold" color={color} style={onSky}>
          {main}
        </Text>
        {isDated && (
          <Text kind="caption" color="muted" style={onSky}>
            <Age savedAt={savedAt} />
          </Text>
        )}
      </View>
    </View>
  );
}

/** Counts up while it is on screen. */
function Age({ savedAt }: { savedAt: Date }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return ageWords(savedAt, now);
}

/** Laid over the surface color, so a see-through one looks the same on any background. */
const backs: Record<Status, (colors: Colors) => string> = {
  updating: (colors) => colors.accentSoft,
  noSignal: (colors) => colors.surfaceSoft,
  failed: (colors) => `${colors.danger}17`,
};

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  sky: { alignSelf: "flex-start", backgroundColor: "rgba(4, 12, 28, 0.5)" },
  words: { flexShrink: 1 },
});

// Inspect existing grants locally. Only the person can change them in system settings.
import { getCameraPermissionsAsync, getMediaLibraryPermissionsAsync } from "expo-image-picker";
import { getForegroundPermissionsAsync } from "expo-location";
import { getPermissionsAsync } from "expo-notifications";
import { useEffect, useState } from "react";
import { AppState, Linking, Pressable } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { Sheet } from "../../../ui/sheet";
import { SkeletonRows } from "../../../ui/skeleton";
import { LoadProblem } from "../../../ui/states";

function status(answer: { granted: boolean; status: string }) {
  return answer.granted ? "On" : answer.status === "undetermined" ? "Not asked yet" : "Off";
}

async function readPhone() {
  const [location, notifications, camera, photos] = await Promise.all([
    getForegroundPermissionsAsync(),
    getPermissionsAsync(),
    getCameraPermissionsAsync(),
    getMediaLibraryPermissionsAsync(),
  ]);
  const approximate =
    location.android?.accuracy === "coarse" || location.ios?.accuracy === "reduced";
  return [
    [
      "Location",
      location.granted && approximate ? "Approximate" : status(location),
      "An approximate location shows nearby quests. Checking in needs precise location.",
    ],
    ["Notifications", status(notifications), "Offers, messages, pay and safety alerts"],
    ["Camera", status(camera), "Before and after photos"],
    [
      "Photos",
      photos.accessPrivileges === "limited" ? "Selected photos" : status(photos),
      "Only the ones you choose",
    ],
  ] as const;
}

type Rows = Awaited<ReturnType<typeof readPhone>>;

export function Permissions() {
  const { card } = useTheme();
  const [rows, setRows] = useState<Rows>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selected, select] = useState<Rows[number]>();
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let latest = 0;
    async function refresh() {
      const request = ++latest;
      try {
        const result = await readPhone();
        if (request === latest) {
          setRows(result);
          setFailed(false);
        }
      } catch {
        if (request === latest) setFailed(true);
      }
    }
    void refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      latest++;
      subscription.remove();
    };
  }, [retry]);
  async function open() {
    setBusy(true);
    try {
      await Linking.openSettings();
      select(undefined);
    } catch {
      setManual(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {failed && (
        <LoadProblem
          what="phone permissions"
          onRetry={() => {
            setRetry((n) => n + 1);
          }}
        />
      )}
      {!rows && !failed && <SkeletonRows label="Loading phone permissions" count={4} />}
      {rows?.map((row) => (
        <Pressable
          key={row[0]}
          accessibilityRole="button"
          accessibilityLabel={row[0]}
          accessibilityValue={{ text: row[1] }}
          accessibilityHint={row[2]}
          style={[card, { padding: 16, gap: 6 }]}
          onPress={() => {
            setManual(false);
            select(row);
          }}
        >
          <Text kind="heading">{row[0]}</Text>
          <Text color="accentText" kind="label">
            {row[1]}
          </Text>
          <Text color="muted">{row[2]}</Text>
        </Pressable>
      ))}
      <Sheet
        title={selected?.[0] ?? ""}
        about={selected?.[2] ?? ""}
        isOpen={!!selected}
        onClose={() => {
          select(undefined);
        }}
      >
        {manual && (
          <Text accessibilityRole="alert">Open your phone’s settings and choose Questing.</Text>
        )}
        <Button label="Open Settings" isBusy={busy} onPress={() => void open()} />
      </Sheet>
    </>
  );
}

// A read-only, account-bound snapshot supplied by the Settings caller.
import { loadMyPhones } from "@questing/shared/actions/contact";
import { View } from "react-native";
import { z } from "zod";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Button } from "../../ui/button";
import { SkeletonRows } from "../../ui/skeleton";
import { Empty, LoadProblem } from "../../ui/states";
import { StatusLine } from "../../ui/status-line";

const snapshot = loadMyPhones.output.extend({ account: z.string(), savedAt: z.date() });
type Snapshot = z.output<typeof snapshot>;
export interface PhoneList {
  saved?: Snapshot;
  status: "updating" | "failed" | null;
  retry: () => void;
}

function orderedPhones(account: string, saved: Snapshot) {
  if (saved.account !== account) return;
  const result = snapshot.safeParse(saved);
  if (!result.success) return;
  const { phones } = result.data;
  if (phones.filter((phone) => phone.isThisPhone).length !== 1) return;
  if (new Set(phones.map((phone) => phone.id.toLowerCase())).size !== phones.length) return;
  return phones.sort(
    (a, b) =>
      Number(b.isThisPhone) - Number(a.isThisPhone) ||
      Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt),
  );
}

function lastUsed(moment: string, freshAt: Date | null) {
  const used = new Date(moment);
  if (freshAt) {
    const yesterday = new Date(freshAt);
    yesterday.setDate(yesterday.getDate() - 1);
    if (used.toDateString() === yesterday.toDateString()) return "Last used yesterday";
  }
  return "Last used " + used.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

interface Props {
  account: string | undefined;
  list: PhoneList | undefined;
  offline: boolean | undefined;
}

export function SignedInPhones({ account, list, offline }: Props) {
  const { card, colors } = useTheme();
  if (!account?.trim() || !list) {
    return (
      <Empty title={offline ? "Connect to load your settings." : "Couldn’t load your settings."} />
    );
  }
  const { saved, retry } = list;
  const status = offline ? "noSignal" : list.status;
  const phones = saved && orderedPhones(account, saved);
  if (!saved || !phones) {
    if (status === "updating") return <SkeletonRows label="Signed-in phones" count={3} />;
    if (status === "noSignal") return <Empty title="Connect to load your settings." />;
    return <LoadProblem what="your settings" onRetry={retry} />;
  }

  const fresh = status === null;
  return (
    <>
      {status === "failed" ? (
        <>
          <StatusLine status="failed" savedAt={saved.savedAt} own="Couldn’t update." />
          <Button label="Try again" kind="second" size="small" onPress={retry} />
        </>
      ) : (
        <StatusLine status={status} savedAt={saved.savedAt} />
      )}
      <View style={[card, { paddingHorizontal: 16 }]}>
        {phones.map(({ id, isThisPhone, model, lastUsedAt }, index) => (
          <View
            key={id}
            accessible
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingVertical: 14,
              borderTopWidth: index ? 1 : 0,
              borderColor: colors.line,
            }}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text kind="label">{isThisPhone ? "This phone" : (model ?? "A phone")}</Text>
              <Text kind="small" color="muted">
                {isThisPhone && fresh
                  ? "Using it now"
                  : lastUsed(lastUsedAt, fresh ? saved.savedAt : null)}
              </Text>
            </View>
            {isThisPhone && fresh && (
              <Text kind="label" color="good">
                Active
              </Text>
            )}
          </View>
        ))}
      </View>
      {fresh && phones.length === 1 && <Text color="muted">You’re only signed in here.</Text>}
    </>
  );
}

// The caller owns the in-memory fixture. Only the acting account's list belongs here.
import type { accountStanding } from "@questing/shared/standing";
import { useState } from "react";
import { Pressable, View } from "react-native";
import type { z } from "zod";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { useAnnounce } from "../../../ui/announce";
import { Button } from "../../../ui/button";
import { SendingLine } from "../../../ui/sending-line";
import { Sheet } from "../../../ui/sheet";
import { SkeletonRows } from "../../../ui/skeleton";
import { Empty, LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";

type Person = { id: string; firstName: string; at: number };
type Change = Person & { blocked: boolean; seen: number; sending: boolean };
type List = { account: string; revision: number; savedAt: Date; people: Person[] };
export type Blocks = { saved: List; pending: Change[]; notice?: string };

// A reply includes a refreshed list. Never retry an unblock against a newer block on our own.
export function reconcile(
  state: Blocks,
  request: Change,
  saved: List,
  result: "accepted" | "refused",
): Blocks {
  if (
    !state.pending.includes(request) ||
    saved.account !== state.saved.account ||
    saved.revision < state.saved.revision
  )
    return state;
  const pending = state.pending.filter((item) => item !== request);
  if (pending.some((item) => item.id === request.id)) return { saved, pending };
  const blocked = saved.people.some((person) => person.id === request.id);
  const name = request.firstName;
  const outcome = blocked ? `${name} is still blocked.` : `${name} isn’t blocked.`;
  if (result === "refused") return { saved, pending, notice: `That didn’t go through. ${outcome}` };
  if (blocked && !request.blocked)
    return { saved, pending, notice: `You also blocked ${name} on another phone. ${outcome}` };
  return { saved, pending, notice: blocked ? `${name} is blocked.` : `${name} is unblocked.` };
}

interface Props {
  account: string;
  verified: boolean;
  standing: z.infer<typeof accountStanding> | undefined;
  state?: Blocks;
  update: (apply: (current: Blocks) => Blocks) => void;
  status: "updating" | "failed" | "noSignal" | null;
  retry: () => void;
}

export function BlockedPeople({
  account,
  verified,
  standing,
  state,
  status,
  retry,
  update,
}: Props) {
  if (!verified || (standing !== "fine" && standing !== "paused") || !account)
    return <Empty title="Waiting for sign-off" />;
  if (!state || state.saved.account !== account) {
    if (status === "noSignal") return <Empty title="Connect to load blocked people." />;
    if (status === "failed") return <LoadProblem what="blocked people" onRetry={retry} />;
    return <SkeletonRows label="Blocked people" count={3} />;
  }
  return (
    <People
      key={JSON.stringify([account, state.saved.revision])}
      state={state}
      status={status}
      update={update}
      retry={retry}
    />
  );
}

function People({
  state,
  status,
  update,
  retry,
}: Pick<Props, "update" | "status" | "retry"> & { state: Blocks }) {
  const { card } = useTheme();
  const { saved, pending, notice } = state;
  useAnnounce(notice);
  const [person, select] = useState<Person>();
  const confirmed = new Map(saved.people.map((item) => [item.id, item]));
  const rows = new Map<string, Person | Change>(confirmed);
  for (const item of pending) rows.set(item.id, item);
  const open = person && rows.get(person.id) === person;
  function close() {
    select(undefined);
  }
  function confirm(target: Person) {
    const change = {
      ...target,
      at: Date.now(),
      blocked: false,
      sending: status !== "noSignal",
      seen: saved.revision,
    };
    update((current) => {
      if (current.saved !== saved || current.pending.some((item) => item.id === target.id))
        return current;
      return { saved, pending: [...current.pending, change] };
    });
    close();
  }
  function takeBack(item: Change) {
    update((current) =>
      current.saved.account === saved.account && current.pending.includes(item) && !item.sending
        ? { ...current, pending: current.pending.filter((change) => change !== item) }
        : current,
    );
  }
  return (
    <>
      <Text accessibilityRole="header" kind="screenTitle">
        Blocked people
      </Text>
      <StatusLine
        status={status}
        savedAt={saved.savedAt}
        {...(status === "failed" && { own: "Couldn’t update." })}
      />
      {status === "failed" && <Button label="Try again" kind="second" onPress={retry} />}
      {notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {rows.size === 0 && (
        <Empty
          title="Nobody is blocked"
          about="Block someone from their profile or from a chat’s menu."
        />
      )}
      {[...rows.values()]
        .sort((a, b) => b.at - a.at)
        .map((item) => {
          const name = item.firstName;
          if ("blocked" in item) {
            const blocked = confirmed.has(item.id);
            return (
              <View key={item.id} style={[card, { padding: 16, gap: 12 }]}>
                <Text kind="label">
                  {blocked ? `${name} is still blocked.` : `${name} isn’t blocked yet.`}
                </Text>
                <SendingLine sending={{ at: item.sending ? "sending" : "waiting" }} />
                {/* S18: keep the proposed block copy behind the sign-off placeholder. */}
                <Text kind="small" color="muted">
                  Waiting for sign-off
                </Text>
                {!item.sending && (
                  <Button
                    label="Take it back"
                    kind="second"
                    onPress={() => {
                      takeBack(item);
                    }}
                  />
                )}
              </View>
            );
          }
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Unblock ${name}`}
              style={({ pressed }) => [
                card,
                { padding: 16, minHeight: 54, opacity: pressed ? 0.6 : 1 },
              ]}
              onPress={() => {
                select(item);
              }}
            >
              <Text kind="label">{name}</Text>
              <Text color="muted" kind="small">
                Tap to unblock
              </Text>
            </Pressable>
          );
        })}
      {open && (
        <Sheet
          isOpen
          onClose={close}
          title={`Unblock ${person.firstName}?`}
          about="While blocked, you can’t message each other. Booked work still stands."
        >
          <Button label="Cancel" kind="second" onPress={close} />
          <Button
            label="Unblock"
            onPress={() => {
              confirm(person);
            }}
          />
        </Sheet>
      )}
    </>
  );
}

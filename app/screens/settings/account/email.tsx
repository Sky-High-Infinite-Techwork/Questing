// Read-only Email. Both the saved answer and subsequent reads come from the fixture caller.
import { loadMyNumberAndEmail } from "@questing/shared/actions/contact";
import { emailAddress } from "@questing/shared/fields";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { AppState, RefreshControl, type RefreshControlProps, View } from "react-native";
import { z } from "zod";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { useAnnounce } from "../../../ui/announce";
import { Button } from "../../../ui/button";
import { SkeletonRows } from "../../../ui/skeleton";
import { Empty, LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";

const contact = loadMyNumberAndEmail.output;
const snapshot = contact
  .extend({
    account: z.string(),
    savedAt: z.date(),
    phone: contact.shape.phone.trim().min(1),
    email: emailAddress.nullable(),
    unconfirmedEmail: contact.shape.unconfirmedEmail
      .unwrap()
      .extend({ address: emailAddress })
      .nullable(),
  })
  .refine(({ email, unconfirmedEmail }) => email !== unconfirmedEmail?.address);

export interface EmailFixture {
  saved?: z.input<typeof snapshot>;
  load: () => Promise<unknown>;
}

function read(account: string | undefined, answer: unknown) {
  if (!account?.trim()) return;
  const result = snapshot.safeParse(answer);
  if (!result.success || result.data.account !== account) return;
  const { email, unconfirmedEmail, savedAt } = result.data;
  return { email, unconfirmedEmail, savedAt };
}

interface Props {
  account: string | undefined;
  fixture: EmailFixture | undefined;
  offline: boolean | undefined;
  frame: (body: ReactNode, refresh?: ReactElement<RefreshControlProps>) => ReactNode;
}

export function Email({ account, fixture, offline, frame }: Props) {
  const { colors } = useTheme();
  const [{ saved, status }, setResult] = useState<{
    saved: ReturnType<typeof read>;
    status: "updating" | "failed" | null;
  }>(() => ({ saved: read(account, fixture?.saved), status: "updating" }));
  const [attempt, setAttempt] = useState(0);
  const load = account?.trim() && !offline ? fixture?.load : undefined;
  function retry() {
    setAttempt((n) => n + 1);
  }

  useEffect(() => {
    if (!load) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") retry();
    });
    return () => {
      subscription.remove();
    };
  }, [load]);

  useEffect(() => {
    if (!load) return;
    let current = true;
    async function refresh(get: EmailFixture["load"]) {
      setResult((previous) => ({ ...previous, status: "updating" }));
      let next;
      try {
        next = read(account, await get());
      } catch {
        next = undefined;
      }
      if (!current) return;
      setResult((previous) =>
        next && (!previous.saved || next.savedAt >= previous.saved.savedAt)
          ? { saved: next, status: null }
          : { ...previous, status: "failed" },
      );
    }
    void refresh(load);
    return () => {
      current = false;
    };
  }, [account, load, attempt]);

  if (!account?.trim() || !fixture)
    return frame(
      <Empty title={offline ? "Connect to load your settings." : "Couldn’t load your settings."} />,
    );

  const update = offline ? "noSignal" : status;
  const pull = offline ? undefined : (
    <RefreshControl
      refreshing={status === "updating"}
      onRefresh={retry}
      tintColor={colors.accent}
    />
  );
  if (!saved) {
    if (offline) return frame(<Empty title="Connect to load your settings." />);
    return frame(
      status === "updating" ? (
        <SkeletonRows label="Email" count={2} />
      ) : (
        <LoadProblem what="your settings" onRetry={retry} />
      ),
      pull,
    );
  }
  return frame(
    <>
      <StatusLine status={update} savedAt={saved.savedAt} />
      {update === "failed" && (
        <Button label="Try again" size="small" kind="second" onPress={retry} />
      )}
      <Addresses {...saved} />
    </>,
    pull,
  );
}

function Addresses({ email, unconfirmedEmail: pending }: NonNullable<ReturnType<typeof read>>) {
  const { card } = useTheme();
  const expires = pending ? Date.parse(pending.linkExpiresAt) : 0;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expires || expires <= now) return;
    const remaining = Math.max(0, expires - Date.now());
    const timer = setTimeout(
      () => {
        setNow(Date.now());
      },
      Math.min(remaining, 86_400_000),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [expires, now]);
  const expired = expires <= now;
  const title = pending
    ? expired
      ? "Your link ran out"
      : "Not confirmed yet"
    : email
      ? "Your email is confirmed"
      : "Not added";
  useAnnounce(title);
  return (
    <View style={[card, { padding: 16, gap: 8 }]}>
      <Text
        accessibilityLiveRegion="polite"
        kind="heading"
        color={pending && expired ? "danger" : "ink"}
      >
        {title}
      </Text>
      {pending ? (
        <>
          <Text kind="label">New: {pending.address}</Text>
          {email && (
            <Text color="muted">Receipts still go to {email} until you confirm the new one.</Text>
          )}
        </>
      ) : (
        email && <Text kind="label">{email}</Text>
      )}
    </View>
  );
}

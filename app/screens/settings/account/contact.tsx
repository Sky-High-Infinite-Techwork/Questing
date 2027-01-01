// Read-only Email and Phone. Both the saved answer and subsequent reads come from the fixture caller.
import { loadMyNumberAndEmail } from "@questing/shared/actions/contact";
import { emailAddress, usPhone } from "@questing/shared/fields";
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
    phone: contact.shape.phone.refine((value) => value.trim().length > 0),
    email: emailAddress.nullable(),
    unconfirmedEmail: contact.shape.unconfirmedEmail
      .unwrap()
      .extend({ address: emailAddress })
      .nullable(),
  })
  .refine(({ email, unconfirmedEmail }) => email !== unconfirmedEmail?.address);

export interface ContactFixture {
  saved?: z.input<typeof snapshot>;
  load: () => Promise<unknown>;
}

type Page = "Email" | "Phone";

function read(page: Page, account: string | undefined, answer: unknown) {
  if (!account?.trim()) return;
  const result = snapshot.safeParse(answer);
  if (!result.success || result.data.account !== account) return;
  const { email, unconfirmedEmail, phone, savedAt } = result.data;
  if (page === "Email") return { page, email, unconfirmedEmail, savedAt };

  // A16 returns a canonical number. Don't repair a malformed reply as if it were typed input.
  const parsed = usPhone.safeParse(phone);
  if (!parsed.success || parsed.data !== phone) return;
  return { page, phone, savedAt };
}

interface Props {
  page: Page;
  account: string | undefined;
  fixture: ContactFixture | undefined;
  offline: boolean | undefined;
  frame: (body: ReactNode, refresh?: ReactElement<RefreshControlProps>) => ReactNode;
}

export function Contact({ page, account, fixture, offline, frame }: Props) {
  const { colors } = useTheme();
  const [{ saved, status }, setResult] = useState<{
    saved: ReturnType<typeof read>;
    status: "updating" | "failed" | null;
  }>(() => ({ saved: read(page, account, fixture?.saved), status: "updating" }));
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
    async function refresh(get: ContactFixture["load"]) {
      setResult((previous) => ({ ...previous, status: "updating" }));
      let next;
      try {
        next = read(page, account, await get());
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
  }, [page, account, load, attempt]);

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
        <SkeletonRows label={page} count={2} />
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
      {saved.page === "Phone" ? <NumberCard phone={saved.phone} /> : <Addresses {...saved} />}
    </>,
    pull,
  );
}

function NumberCard({ phone }: { phone: string }) {
  const { card } = useTheme();
  const number = phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");
  return (
    <View style={[card, { padding: 16 }]}>
      <Text kind="intro">Now {number}. You use it to log in.</Text>
    </View>
  );
}

function Addresses({
  email,
  unconfirmedEmail: pending,
}: Extract<ReturnType<typeof read>, { page: "Email" }>) {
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

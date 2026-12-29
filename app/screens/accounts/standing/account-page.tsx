// Why an account is paused or closed, what still works, and the way to answer. The rows at the end
// lead to pages other sections own, so a row shows only once its page exists.
import type { ActionResult } from "@questing/shared/action";
import type { loadMyStanding } from "@questing/shared/actions/standing";
import { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useRead } from "../../../data/use-read";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { SkeletonRows } from "../../../ui/skeleton";
import { Empty, LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";
import { Card, CardLine, Row, type RowProps } from "./parts";
import { YourSide } from "./your-side";

type Standing = Extract<ActionResult<typeof loadMyStanding>, { ok: true }>["data"];
type Stopped = Exclude<Standing, { standing: "fine" }>;

interface Links {
  onGuidelines?: () => void;
  onDownloadData?: () => void;
  onSupport?: () => void;
  /** Shows only on a closed account. A paused person finds it in Settings. */
  onSignOut?: () => void;
}

export function AccountPage(links: Links) {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const read = useRead("loadMyStanding", {});
  return (
    <ScrollView
      testID="account page"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.page, { paddingBottom: bottom + 24 }]}
      refreshControl={
        <RefreshControl
          refreshing={read.isPulled}
          onRefresh={read.onPull}
          tintColor={colors.accent}
        />
      }
    >
      {describe()}
    </ScrollView>
  );

  function describe() {
    switch (read.status) {
      case "opening":
        return null;
      case "loading":
        return <SkeletonRows label="Loading your account" count={3} />;
      case "failed":
        return <LoadProblem what="your account" />;
      case "gone":
        return <Empty title={read.message} />;
      case "ready":
        return (
          <>
            <StatusLine status={read.update} {...(read.savedAt && { savedAt: read.savedAt })} />
            {read.data.standing === "fine" ? (
              // SIGN-OFF S8: these words aren't in the design yet.
              <Empty title="Your account is open" about="Waiting for sign-off" />
            ) : (
              <Why stopped={read.data} hasSignal={read.update !== "noSignal"} links={links} />
            )}
          </>
        );
    }
  }
}

interface WhyProps {
  stopped: Stopped;
  hasSignal: boolean;
  links: Links;
}

function Why({ stopped, hasSignal, links }: WhyProps) {
  const [isWriting, setIsWriting] = useState(false);
  const isClosed = stopped.standing === "closed";
  const sent = isClosed ? stopped.appeal : stopped.side;
  return (
    <>
      <View style={styles.top}>
        <Text kind="screenTitle" accessibilityRole="header">
          Your account is {stopped.standing}
        </Text>
        <Text kind="intro" color="muted">
          {isClosed
            ? "You can appeal once. A different person looks at it."
            : "Nothing is decided yet."}
        </Text>
      </View>
      <Card title="Why">
        <CardLine mark={isClosed ? "off" : "info"} words={stopped.why} />
        {isClosed ? (
          <CardLine
            mark="info"
            words={`A person on our team decided this on ${dayOf(stopped.closedAt)}`}
          />
        ) : (
          <CardLine
            mark="checking"
            words="A person on our team is checking. They decide within 3 days."
          />
        )}
      </Card>
      <Card title="What still works">
        <CardLine mark="works" words="Pay you already earned still lands" />
        <CardLine mark="works" words="Your receipts, chats and data" />
        <CardLine mark="works" words={isClosed ? "Support" : "Safety and Call 911"} />
      </Card>
      <Card title="What’s off">
        {/* SIGN-OFF S8: "Posting, offering and booking". The word "booking" is new there. */}
        <CardLine mark="off" words="Waiting for sign-off" />
        {isClosed && <CardLine mark="off" words="Signing up again" />}
      </Card>
      {sent ? (
        <Sent words={sentWords(stopped)} />
      ) : (
        <Button
          label={isClosed ? "Appeal this" : "Tell us your side"}
          onPress={() => {
            setIsWriting(true);
          }}
        />
      )}
      <Rows links={links} isClosed={isClosed} />
      <YourSide
        startedAt={startOf(stopped)}
        standing={stopped.standing}
        isSent={sent !== null}
        hasSignal={hasSignal}
        isOpen={isWriting}
        onClose={() => {
          setIsWriting(false);
        }}
      />
    </>
  );
}

function startOf(stopped: Stopped) {
  return stopped.standing === "paused" ? stopped.pausedAt : stopped.closedAt;
}

function sentWords(stopped: Stopped) {
  if (stopped.standing === "paused") {
    return {
      title: "We have your side",
      about: "Whoever decides reads it first. We’ll tell you as soon as it’s settled.",
    };
  }
  if (stopped.appeal?.decidedAt) {
    // SIGN-OFF S8: the design has no words yet for an appeal that was turned down.
    return { title: "Your appeal was decided", about: "Waiting for sign-off" };
  }
  return {
    title: "Your appeal is in",
    about:
      "Someone who didn’t make the first decision is looking at it. You’ll hear within 3 days, and that answer is final.",
  };
}

function Sent({ words: { title, about } }: { words: ReturnType<typeof sentWords> }) {
  return (
    <Card title={title}>
      <Text color="muted">{about}</Text>
    </Card>
  );
}

function Rows({ links, isClosed }: { links: Links; isClosed: boolean }) {
  const { card, colors } = useTheme();
  const { onGuidelines, onDownloadData, onSupport, onSignOut } = links;
  const all: (Omit<RowProps, "onPress"> & { onPress: (() => void) | undefined })[] = [
    { icon: "heart", label: "Community guidelines", onPress: onGuidelines },
    { icon: "data", label: "Download my data", onPress: onDownloadData },
    { icon: "help", label: "Contact support", onPress: onSupport },
    { icon: "right", label: "Sign out", onPress: isClosed ? onSignOut : undefined },
  ];
  const rows = all.flatMap(({ onPress, ...row }) => (onPress ? [{ ...row, onPress }] : []));
  if (rows.length === 0) return null;
  return (
    <View style={[card, styles.rows]}>
      {rows.map((row, index) => (
        <View
          key={row.label}
          style={index > 0 && { borderTopWidth: 1, borderTopColor: colors.line }}
        >
          <Row {...row} />
        </View>
      ))}
    </View>
  );
}

/** Like "Dec 16", by the phone's own clock. */
function dayOf(moment: string): string {
  return new Date(moment).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const styles = StyleSheet.create({
  page: { paddingTop: 16, paddingHorizontal: 18, gap: 16 },
  top: { gap: 4 },
  rows: { paddingHorizontal: 16 },
});

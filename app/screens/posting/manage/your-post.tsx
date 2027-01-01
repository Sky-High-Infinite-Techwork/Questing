// Your post: the poster's own quest. They edit it until someone is booked. After that the terms are
// locked, and they can ask for extra work. Other sections' parts go in places.tsx.
import { type ReactNode, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useRead } from "../../../data/use-read";
import { useNow } from "../../../look/use-view";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { useAnnounce } from "../../../ui/announce";
import { Button } from "../../../ui/button";
import { Icon } from "../../../ui/icon";
import { Bone, Skeleton } from "../../../ui/skeleton";
import { LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";
import { words } from "../../../ui/words";
import type { Draft } from "../form/draft";
import { EditQuest } from "../form/edit-quest";
import type { ExtraJob } from "../form/extra-job-facts";
import { Card, EditRow } from "./card";
import { EditSheet } from "./edit-sheet";
import { Ended } from "./ended";
import { ExtraWork } from "./extra-work";
import { type MyPost, places } from "./places";
import { Summary } from "./summary";
import { lockedTerms } from "./terms";

interface Props {
  questId: string;
  /** Opens it on the day and time, for a quest whose time passed. */
  picksTime: boolean;
  onBack: () => void;
  onPostAsNew: (extra: ExtraJob) => void;
  /** Starts a new post with everything from this one. */
  onPostAgain: () => void;
  /** Set while the screen is out of sight. */
  isPaused: boolean;
}

/** Nobody is booked, so it can all still change. */
const canEdit = ({ status }: MyPost) => status === "open" || status === "private";

export function YourPost(props: Props) {
  const { questId, picksTime, onBack, onPostAsNew, onPostAgain, isPaused } = props;
  const read = useRead("loadMyPost", { questId });
  const now = useNow(isPaused);
  const post = read.status === "ready" ? read.data : null;
  const [form, setForm] = useState<{ post: MyPost; changes: Partial<Draft> }>();
  // Each opening is a new sheet, so it starts from the quest as it is now.
  const [sheet, setSheet] = useState({ opening: 0, isOpen: false, needsNewTime: false });
  const [hasOpenedTime, setHasOpenedTime] = useState(!picksTime);
  const edit = (needsNewTime = false) => {
    setSheet({ opening: sheet.opening + 1, isOpen: true, needsNewTime });
  };
  if (post && !hasOpenedTime) {
    setHasOpenedTime(true);
    if (canEdit(post)) edit(hasEnded(post, now));
  }

  if (form)
    return (
      <EditQuest
        questId={questId}
        quest={form.post.quest}
        hasOffers={form.post.waitingOffers > 0}
        changes={form.changes}
        onClose={() => {
          setForm(undefined);
        }}
      />
    );

  let shown: ReactNode = null;
  switch (read.status) {
    case "opening":
      break;
    case "loading":
      shown = <Loading />;
      break;
    case "failed":
      shown =
        read.why === "noSignal" ? (
          <StatusLine status="noSignal" own={words.needsSignal} />
        ) : (
          <LoadProblem what="your post" />
        );
      break;
    case "gone":
      shown = <Gone />;
      break;
    case "ready": {
      // A quiet refresh says nothing. One that was pulled does.
      const status = read.isPulled ? "updating" : read.update === "updating" ? null : read.update;
      const isOnline = read.update !== "noSignal";
      shown = (
        <>
          <StatusLine
            status={status}
            {...(read.savedAt && { savedAt: read.savedAt })}
            {...(status === "noSignal" && {
              own: canEdit(read.data)
                ? `${words.savedHere} Picking someone waits for a signal.`
                : words.savedHere,
            })}
          />
          <Summary post={read.data} now={now} />
          <places.Photos post={read.data} />
          {canEdit(read.data) ? (
            <BeforeBooking post={read.data} now={now} onEdit={edit} />
          ) : (
            <AfterBooking
              post={read.data}
              now={now}
              isOnline={isOnline}
              onPostAsNew={onPostAsNew}
              onPostAgain={onPostAgain}
            />
          )}
          <places.Cancel post={read.data} />
          {canEdit(read.data) && (
            <EditSheet
              key={sheet.opening}
              questId={questId}
              quest={read.data.quest}
              waitingOffers={read.data.waitingOffers}
              needsNewTime={sheet.needsNewTime}
              isOnline={isOnline}
              isOpen={sheet.isOpen}
              onClose={() => {
                setSheet({ ...sheet, isOpen: false });
              }}
              onMore={(changes) => {
                setSheet({ ...sheet, isOpen: false });
                setForm({ post: read.data, changes });
              }}
            />
          )}
        </>
      );
    }
  }

  return (
    <Page onBack={onBack} refresh={{ isRunning: read.isPulled, onPull: read.onPull }}>
      {shown}
    </Page>
  );
}

const hasEnded = ({ quest }: MyPost, now: Date) => Date.parse(quest.endsAt) <= now.getTime();

interface PartProps {
  post: MyPost;
  now: Date;
}

function BeforeBooking({
  post,
  now,
  onEdit,
}: PartProps & { onEdit: (needsNewTime?: boolean) => void }) {
  const isPrivate = post.status === "private";
  const what =
    post.quest.kind === "paid" ? "the pay, the time or the details" : "the time or the details";
  return (
    <>
      {isPrivate && <Card title="Private until a card works" color="help" icon="lock" />}
      {isPrivate && <places.CardProblem post={post} />}
      {hasEnded(post, now) && (
        <Card
          title="The time passed"
          color="help"
          icon="clock"
          about="Pick a new one so neighbors can see it again."
        >
          <Button
            label="Pick a new time"
            size="small"
            onPress={() => {
              onEdit(true);
            }}
          />
        </Card>
      )}
      <EditRow
        title="Edit quest"
        about={`Change ${what} before you pick someone`}
        onPress={() => {
          onEdit();
        }}
      />
      {!isPrivate && !(hasEnded(post, now) && post.waitingOffers === 0) && (
        <places.Offers post={post} />
      )}
      {/* SIGN-OFF S6: "booked", and the words for a job further away than 30 days. */}
      <Text kind="small" color="muted">
        If nobody is booked in 30 days, or by the job’s end time if that’s later, the quest expires
        and you pay nothing.
      </Text>
    </>
  );
}

function AfterBooking({
  post,
  now,
  isOnline,
  onPostAsNew,
  onPostAgain,
}: PartProps & Pick<Props, "onPostAsNew" | "onPostAgain"> & { isOnline: boolean }) {
  // A deleted account has no name anymore.
  const who = post.hired?.firstName ?? "Someone";
  switch (post.status) {
    case "done":
      return null;
    case "canceled":
      if (post.endedBecause)
        return <Ended post={post} because={post.endedBecause} onPostAgain={onPostAgain} />;
      return (
        <>
          <Text kind="label" weight="heavy" color="muted">
            Canceled
          </Text>
          <places.Canceled post={post} />
        </>
      );
    default: {
      const isBeforeProof =
        post.status === "booked" || post.status === "on_the_way" || post.status === "working";
      const ask = isBeforeProof
        ? ` Need more done? Ask for extra work. ${who} can say yes or no.`
        : "";
      return (
        <>
          <places.NoShow post={post} />
          <places.AfterWork post={post} />
          <Card
            title="Terms are locked"
            color="accentText"
            icon="lock"
            lines={lockedTerms(post, who, now)}
            about={`${who} is booked, so these can’t change on them.${ask}`}
          />
          <ExtraWork
            post={post}
            who={who}
            isOnline={isOnline}
            onPostAsNew={onPostAsNew}
            canAsk={isBeforeProof}
          />
        </>
      );
    }
  }
}

interface PageProps {
  onBack: () => void;
  refresh: { isRunning: boolean; onPull: () => void };
  children: ReactNode;
}

function Page({ onBack, refresh, children }: PageProps) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View style={[styles.page, { backgroundColor: colors.background, paddingTop: top }]}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          style={({ pressed }) => [
            styles.back,
            {
              backgroundColor: colors.surface,
              borderColor: colors.line,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Icon name="back" color={colors.ink} size={20} />
        </Pressable>
        <Text kind="heading" accessibilityRole="header" style={styles.title}>
          Your post
        </Text>
        <View style={styles.spacer} />
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: 40 + bottom }]}
        refreshControl={
          <RefreshControl
            refreshing={refresh.isRunning}
            onRefresh={refresh.onPull}
            tintColor={colors.accentText}
          />
        }
      >
        {children}
      </ScrollView>
    </View>
  );
}

function Loading() {
  return (
    <Skeleton label="Loading your post">
      <Bone height={76} radius={18} />
      <Bone height={64} radius={18} />
      <Bone height={110} radius={18} />
    </Skeleton>
  );
}

const goneWords = "This quest is no longer up.";

function Gone() {
  useAnnounce(goneWords);
  return <Card title={goneWords} color="help" icon="warning" />;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  back: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  /** As wide as Back, so the title sits in the middle. */
  spacer: { width: 44 },
  title: { flex: 1, textAlign: "center" },
  content: { gap: 12, paddingTop: 4, paddingHorizontal: 18 },
});

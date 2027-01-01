// Every shared part in every state, on one long screen, to look at and to try with a screen reader.
// It is only in the app when EXPO_PUBLIC_QUESTING_GALLERY is 1. A normal build leaves it out.
import { jobTypes } from "@questing/shared/job-types";
import { type ReactNode, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../../theme/text";
import { ThemeProvider, useTheme } from "../../theme/theme";
import { Button } from "../button";
import { ChoicePill } from "../choice-pill";
import { Field } from "../field";
import { GlassButton } from "../glass-button";
import { Icon } from "../icon";
import { JobPicture } from "../job-picture";
import { SendingLine } from "../sending-line";
import { Sheet } from "../sheet";
import { Bone, Skeleton, SkeletonRows } from "../skeleton";
import { Empty, LoadProblem } from "../states";
import { StatusLine } from "../status-line";
import { ToastProvider, useToast } from "../toast";
import { words } from "../words";

const nothing = () => undefined;
const opened = Date.now();
const minutesAgo = (minutes: number) => new Date(opened - minutes * 60_000);

export default function Gallery() {
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <ToastProvider>
          <Parts />
        </ToastProvider>
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

function Parts() {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.page, { paddingTop: top + 16, paddingBottom: bottom + 120 }]}
    >
      <Text kind="screenTitle" accessibilityRole="header">
        Shared parts
      </Text>
      <Looks />
      <Buttons />
      <Fields />
      <Choices />
      <Sheets />
      <Toasts />
      <Section title="How the last update went">
        <StatusLine status="updating" />
        <StatusLine status="noSignal" savedAt={minutesAgo(5)} />
        <StatusLine status="noSignal" own={words.savedHere} />
        <StatusLine status="failed" savedAt={minutesAgo(60 * 49)} />
        <View style={[styles.sky, { backgroundColor: colors.accent }]}>
          <StatusLine status="noSignal" savedAt={minutesAgo(180)} isOnSky />
        </View>
      </Section>
      <Section title="Waiting to go out">
        <SendingLine sending={{ at: "waiting" }} />
        <SendingLine sending={{ at: "waiting", own: "Waiting to send. Not applied yet." }} />
        <SendingLine sending={{ at: "sending" }} />
        <SendingLine
          sending={{ at: "behind", first: { name: "your video" }, onOpenFirst: nothing }}
        />
        <SendingLine sending={{ at: "behind", first: "refused", onOpenFirst: nothing }} />
        <SendingLine sending={{ at: "unsure" }} />
        <SendingLine sending={{ at: "failed", onRetry: nothing, onRemove: nothing }} />
        <SendingLine
          sending={{
            at: "refused",
            reason: "This quest already has everyone it needs.",
            onFix: nothing,
            onRetry: nothing,
            onRemove: nothing,
          }}
        />
        <SendingLine
          sending={{ at: "late", since: minutesAgo(60 * 50), onSend: nothing, onRemove: nothing }}
        />
      </Section>
      <Section title="Kinds of work">
        <View style={styles.row}>
          {jobTypes.map((jobType) => (
            <JobPicture key={jobType} jobType={jobType} width={56} height={56} radius={18} />
          ))}
        </View>
        <JobPicture jobType="Fencing" width={312} height={390} />
      </Section>
      <Section title="A button over a picture">
        <View style={[styles.sky, { backgroundColor: colors.accent }]}>
          <GlassButton
            label="Look out"
            onPress={nothing}
            icon={(color) => <Icon name="warning" color={color} size={20} />}
          />
        </View>
      </Section>
      <Section title="Loading">
        <SkeletonRows label="Loading your quests" count={3} />
        <Skeleton label="Loading your next step">
          <Bone height={78} radius={24} />
        </Skeleton>
      </Section>
      <Section title="Nothing here, and didn’t load">
        <Empty
          title="No quests yet."
          about="Quests you apply for show up here."
          action={{ label: "Find work", onPress: nothing }}
        />
        <Empty title="No decisions yet." />
        <LoadProblem what="your quests" />
        <LoadProblem what="your notifications" onRetry={nothing} />
      </Section>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text kind="heading" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function Looks() {
  const { appearance, changeAppearance, colorMode } = useTheme();
  const { largerText } = appearance;
  return (
    <View style={styles.row}>
      <Button
        label={colorMode === "dark" ? "Go light" : "Go dark"}
        kind="second"
        size="small"
        onPress={() => {
          changeAppearance({ colorMode: colorMode === "dark" ? "light" : "dark" });
        }}
      />
      <Button
        label={largerText ? "Usual text" : "Larger text"}
        kind="second"
        size="small"
        onPress={() => {
          changeAppearance({ largerText: !largerText });
        }}
      />
    </View>
  );
}

function Buttons() {
  return (
    <Section title="Buttons">
      <Button label="Post it" onPress={nothing} />
      <Button label="Post it" onPress={nothing} isReady={false} />
      <Button label="Sending…" onPress={nothing} isBusy />
      <Button label="Book again" onPress={nothing} isReady={false} note={words.needsSignal} />
      <Button label="Stay signed in" kind="second" onPress={nothing} />
      <Button label="Delete my account" kind="danger" onPress={nothing} />
      <Button label="Not yet" kind="plain" onPress={nothing} />
      <Button label="I’m in" onPress={nothing} hasTap />
      <View style={styles.row}>
        <Button label="Try again" size="small" onPress={nothing} />
        <Button label="Clear filters" kind="second" size="small" onPress={nothing} />
        <Button label="Remove" kind="plain" size="small" onPress={nothing} />
      </View>
    </Section>
  );
}

function Fields() {
  const [title, setTitle] = useState("Mow the lawn");
  const [pay, setPay] = useState("");
  const [why, setWhy] = useState("");
  return (
    <Section title="Fields">
      <Field label="Title" value={title} onChangeText={setTitle} />
      <Field
        label="Pay"
        start="$"
        value={pay}
        onChangeText={setPay}
        placeholder="45"
        keyboardType="number-pad"
        help="Whole dollars. You pay when the work is done."
      />
      <Field
        label="Pay"
        start="$"
        value={pay}
        onChangeText={setPay}
        keyboardType="number-pad"
        problem="Enter what the worker gets."
      />
      <Field
        label="Why"
        value={why}
        onChangeText={setWhy}
        placeholder="What still isn’t right?"
        multiline
      />
    </Section>
  );
}

function Choices() {
  const [picked, setPicked] = useState("Afton");
  return (
    <Section title="A picked choice">
      <View accessibilityRole="radiogroup" accessibilityLabel="Town" style={styles.row}>
        {["Afton", "Thayne", "Star Valley Ranch"].map((name) => (
          <ChoicePill
            key={name}
            label={name}
            isPicked={name === picked}
            onPress={() => {
              setPicked(name);
            }}
          />
        ))}
      </View>
    </Section>
  );
}

function Sheets() {
  const [open, setOpen] = useState<"short" | "long" | null>(null);
  const [why, setWhy] = useState("");
  const close = () => {
    setOpen(null);
  };
  return (
    <Section title="Sheets">
      <View style={styles.row}>
        <Button
          label="Short sheet"
          kind="second"
          size="small"
          onPress={() => {
            setOpen("short");
          }}
        />
        <Button
          label="Long sheet"
          kind="second"
          size="small"
          onPress={() => {
            setOpen("long");
          }}
        />
      </View>
      <Sheet
        isOpen={open === "short"}
        onClose={close}
        title="Sign out?"
        about="Your quests, chats and pay stay safe. Sign back in with your phone number any time."
      >
        <Button label="Sign out" onPress={close} />
        <Button label="Stay signed in" kind="second" onPress={close} />
      </Sheet>
      <Sheet isOpen={open === "long"} onClose={close} title="Pick a town">
        <Field label="Why" value={why} onChangeText={setWhy} multiline />
        {Array.from({ length: 14 }, (_, index) => (
          <Button key={index} label={`Choice ${String(index + 1)}`} kind="second" onPress={close} />
        ))}
      </Sheet>
    </Section>
  );
}

function Toasts() {
  const show = useToast();
  return (
    <Section title="Toasts">
      <View style={styles.row}>
        <Button
          label="It worked"
          kind="second"
          size="small"
          onPress={() => {
            show("Profile saved");
          }}
        />
        <Button
          label="Heads up"
          kind="second"
          size="small"
          onPress={() => {
            show(words.queued, "heads up");
          }}
        />
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 18, gap: 28 },
  section: { gap: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  sky: { padding: 16, borderRadius: 24 },
});

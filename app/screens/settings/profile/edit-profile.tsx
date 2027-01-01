// Edit profile text only. The fixture caller owns the saved snapshot and navigation.
import type { ActionInput } from "@questing/shared/action";
import type { updateProfile } from "@questing/shared/actions/settings";
import { words } from "@questing/shared/fields";
import { useRef, useState } from "react";
import { type TextInputInstance, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { Field } from "../../../ui/field";
import { SkeletonRows } from "../../../ui/skeleton";
import { Empty, LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";

export type ProfileText = {
  [K in "firstName" | "lastName" | "headline" | "bio"]: Exclude<
    ActionInput<typeof updateProfile>[K],
    undefined
  >;
};
type Loading = "updating" | "noSignal" | "failed";
type Loaded = {
  profile: {
    account: string;
    revision: number;
    savedAt: Date;
    saved: ProfileText;
    reviewPending?: boolean;
  };
  status: Loading | null;
  save: (patch: Partial<ProfileText>) => void;
  done: () => void;
};

export function EditProfile(
  props: Loaded | { profile?: never; status: Loading; retry: () => void },
) {
  if (!props.profile) {
    if (props.status === "updating") return <SkeletonRows count={4} label="Edit profile" />;
    if (props.status === "noSignal") return <Empty title="Connect to load your settings." />;
    return <LoadProblem what="your settings" onRetry={props.retry} />;
  }
  const { account, revision, reviewPending } = props.profile;
  // SIGN-OFF S17 / S18: keep review details and actions unavailable.
  if (reviewPending) return <Empty title="Waiting for sign-off" />;
  return <Editor key={JSON.stringify([account, revision])} {...props} />;
}

const name = words(50);
function nameProblem(text: string, which: "first" | "last") {
  if (!text.trim()) return `Enter your ${which} name.`;
  if (!name.safeParse(text).success) return "Keep this to 50 characters.";
}

function Editor({ profile, status, save, done }: Loaded) {
  const { colors } = useTheme();
  const { saved, savedAt } = profile;
  const [first, setFirst] = useState(saved.firstName);
  const [last, setLast] = useState(saved.lastName);
  const [headline, setHeadline] = useState(saved.headline ?? "");
  const [bio, setBio] = useState(saved.bio ?? "");
  const leaving = useRef(false);
  const firstInput = useRef<TextInputInstance>(null);
  const lastInput = useRef<TextInputInstance>(null);
  const headlineInput = useRef<TextInputInstance>(null);
  const bioInput = useRef<TextInputInstance>(null);

  const firstProblem = nameProblem(first, "first");
  const lastProblem = nameProblem(last, "last");
  const headlineProblem = headline.trim().length > 80 ? "Keep this to 80 characters." : undefined;
  // A saved bio may be longer than the editor limit. Never normalize it on an unrelated save.
  const bioChanged = bio !== (saved.bio ?? "");
  const bioProblem = bioChanged && bio.length > 200 ? "Keep this to 200 characters." : undefined;
  const ready = !firstProblem && !lastProblem && !headlineProblem && !bioProblem;
  const initials = [first, last]
    .map((part) => Array.from(part.trim())[0])
    .join("")
    .toUpperCase();

  function submit() {
    if (leaving.current) return;
    if (firstProblem) return firstInput.current?.focus();
    if (lastProblem) return lastInput.current?.focus();
    if (headlineProblem) return headlineInput.current?.focus();
    if (bioProblem) return bioInput.current?.focus();
    leaving.current = true;
    const patch: Partial<ProfileText> = {};
    if (first.trim() !== saved.firstName.trim()) patch.firstName = first.trim();
    if (last.trim() !== saved.lastName.trim()) patch.lastName = last.trim();
    const work = headline.trim() || null;
    const about = bio.trim() || null;
    if (headline !== (saved.headline ?? "") && work !== saved.headline) patch.headline = work;
    if (bioChanged && about !== saved.bio) patch.bio = about;
    if (Object.keys(patch).length) save(patch);
    done();
  }

  return (
    <View style={{ gap: 16 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <Text kind="title" accessibilityRole="header">
          Edit profile
        </Text>
        <Button kind="plain" size="small" label="Save" isReady={ready} onPress={submit} />
      </View>
      <StatusLine status={status} savedAt={savedAt} />
      <View
        style={{
          alignSelf: "center",
          minWidth: 72,
          minHeight: 72,
          padding: 12,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 48,
          backgroundColor: colors.accentSoft,
        }}
      >
        <Text kind="title" color="accentText" accessible={false}>
          {initials}
        </Text>
      </View>
      <Field
        label="First name"
        input={firstInput}
        autoCapitalize="words"
        value={first}
        onChangeText={setFirst}
        problem={firstProblem}
      />
      <Field
        label="Last name"
        input={lastInput}
        autoCapitalize="words"
        value={last}
        onChangeText={setLast}
        problem={lastProblem}
      />
      <Field
        label="What you do"
        input={headlineInput}
        value={headline}
        onChangeText={setHeadline}
        problem={headlineProblem}
      />
      <View style={{ gap: 6 }}>
        <Field
          label="About you"
          input={bioInput}
          multiline
          numberOfLines={4}
          value={bio}
          onChangeText={setBio}
          problem={bioProblem}
        />
        <Text kind="small" color="muted" style={{ textAlign: "right" }}>
          {bio.length} / 200
        </Text>
      </View>
      <Button label="Save changes" isReady={ready} onPress={submit} />
    </View>
  );
}

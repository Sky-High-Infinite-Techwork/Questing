// Shared by Edit profile, Service area and the distance shortcut. The caller owns the fixture.
import type { ActionInput } from "@questing/shared/action";
import type { updateProfile } from "@questing/shared/actions/settings";
import { travelRadius } from "@questing/shared/fields";
import { isServiceTown, serviceTowns } from "@questing/shared/service-area";
import { useRef, useState } from "react";
import { Pressable, type TextInputChangeEvent, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { DistancePicker, showMiles } from "../../../ui/distance";
import { Field } from "../../../ui/field";
import { SendingLine } from "../../../ui/sending-line";
import { SkeletonRows } from "../../../ui/skeleton";
import { Empty, LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";

type Patch = {
  [K in "town" | "travelRadiusMiles"]?: NonNullable<ActionInput<typeof updateProfile>[K]>;
};
type Snapshot = { town: string | null; travelRadiusMiles: number; revision: number; savedAt: Date };
export type Area = {
  account: string;
  saved: Snapshot;
  pending?: Patch;
  refused?: Patch;
  conflict?: boolean;
};

type Loading = "updating" | "failed" | "noSignal";
type Loaded = {
  area: Area;
  status: Loading | null;
  distanceOnly: boolean;
  onboard: () => void;
  save: (patch: Patch) => void;
  done: () => void;
};

export function ServiceArea(props: Loaded | { area?: never; status: Loading; retry: () => void }) {
  if (!props.area) {
    if (props.status === "updating") return <SkeletonRows count={2} label="Service area" />;
    if (props.status === "noSignal") return <Empty title="Connect to load your settings." />;
    return <LoadProblem what="your settings" onRetry={props.retry} />;
  }
  const { account, saved, pending, conflict } = props.area;
  if (saved.town === null) return <Button label="Finish signing up" onPress={props.onboard} />;
  if (pending)
    return (
      <>
        <Text>
          {pending.town ?? saved.town} ·{" "}
          {showMiles(pending.travelRadiusMiles ?? saved.travelRadiusMiles)} mi
        </Text>
        <SendingLine
          sending={props.status === "noSignal" ? { at: "waiting" } : { at: "sending" }}
        />
      </>
    );
  return (
    <Editor
      key={JSON.stringify([account, saved.revision, conflict])}
      {...props}
      home={saved.town}
    />
  );
}

function Towns({ town, pick }: { town: string; pick: (name: string) => void }) {
  const { colors } = useTheme();
  return (
    <>
      <Text kind="label">Home town</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Home town"
        style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}
      >
        {serviceTowns.map((name) => {
          const checked = town === name;
          return (
            <Pressable
              key={name}
              accessibilityLabel={name}
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              onPress={() => {
                pick(name);
              }}
              style={{
                minHeight: 44,
                paddingHorizontal: 13,
                justifyContent: "center",
                borderRadius: 22,
                borderWidth: 1,
                backgroundColor: checked ? colors.accentSoft : colors.surface,
                borderColor: checked ? colors.accent : colors.line,
              }}
            >
              <Text kind="small" weight="bold" color={checked ? "accentText" : "ink"}>
                {name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

const invalid = "Enter a whole number of miles, starting at 1.";

function milesOf(text: string) {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return;
  return travelRadius.safeParse(Number(text.replaceAll(",", ""))).data;
}

function Editor({ area, status, distanceOnly, home, save, done }: Loaded & { home: string }) {
  const { card } = useTheme();
  const { saved } = area;
  const refused = area.conflict ? undefined : area.refused;
  const [retrying, setRetrying] = useState(false);
  const [town, pick] = useState(distanceOnly ? home : (refused?.town ?? home));
  const [text, edit] = useState(String(refused?.travelRadiusMiles ?? saved.travelRadiusMiles));
  const [correcting, correct] = useState(false);
  const leaving = useRef(false);
  const miles = milesOf(text);
  const outside = !isServiceTown(town);
  const ready = !outside && miles !== undefined;
  function submit() {
    if (!ready || leaving.current) return;
    leaving.current = true;
    const patch: Patch = {};
    if (town !== home) patch.town = town;
    if (miles !== saved.travelRadiusMiles) patch.travelRadiusMiles = miles;
    if (Object.keys(patch).length) save(patch);
    done();
  }

  // The shared picker removes punctuation and ignores long edits. Catch those before
  // normalization so a pasted fraction cannot become a different, valid distance.
  const guard = {
    onChangeCapture(event: TextInputChangeEvent) {
      const raw = event.nativeEvent.text;
      edit(raw);
      if (milesOf(raw) === undefined) {
        event.stopPropagation();
        correct(true);
      }
    },
  };

  return (
    <View style={{ gap: 16 }}>
      <StatusLine status={status} savedAt={saved.savedAt} />
      {area.conflict && !retrying ? (
        <>
          <Text>
            {home} · {showMiles(saved.travelRadiusMiles)} mi
          </Text>
          <StatusLine
            status="failed"
            own="This was changed on another phone too, so we kept that one."
          />
          <Button
            label="Change it again"
            onPress={() => {
              setRetrying(true);
            }}
          />
        </>
      ) : (
        <>
          {refused && <StatusLine status="failed" own="Couldn’t save this. Try again." />}
          {!distanceOnly && <Towns town={town} pick={pick} />}
          {outside && <StatusLine status="failed" own="Questing isn’t open in that town yet." />}
          <View style={[card, { padding: 16, gap: 12 }]}>
            <Text kind="label" accessibilityRole="header">
              How far will you go?
            </Text>
            <Text kind="small" color="muted">
              {distanceOnly && `For work, from ${home}. Go as far as you like. `}Quests farther away
              are hidden
            </Text>
            {correcting || miles === undefined ? (
              <Field
                label="How far you will go, in miles"
                autoFocus
                inputMode="numeric"
                value={text}
                onChangeText={edit}
                problem={miles === undefined ? invalid : undefined}
                onSubmitEditing={() => {
                  if (miles !== undefined) correct(false);
                }}
              />
            ) : (
              <View {...guard} collapsable={false}>
                <DistancePicker
                  miles={miles}
                  onChange={(value) => {
                    edit(String(value));
                  }}
                />
              </View>
            )}
          </View>
          <Button label="Save" isReady={ready} onPress={submit} />
        </>
      )}
    </View>
  );
}

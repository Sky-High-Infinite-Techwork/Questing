import { jobPlace } from "@questing/shared/fields";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { z } from "zod";

import { keep, type KeepResult, readKept } from "../../../store/kept";
import type { Store } from "../../../store/people-store";
import { useStore } from "../../../store/use-kept";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { SkeletonRows } from "../../../ui/skeleton";
import { LoadProblem } from "../../../ui/states";
import { useToast } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { type Draft, newDraft, newPostDraft } from "./draft";
import { JobFields } from "./job-fields";
import type { Place } from "./place-lookup";
import { WhenPlace } from "./when-place";

const places = "posting.places";
const recent = z.array(jobPlace).max(3);
// Places last until displaced or the account store is wiped. Only the draft ages out.
const lifetimeDays = 90_000_000;

function remember(place: Place, saved: Place[]) {
  const key = (p: Place) => JSON.stringify([p.address.trim(), p.town, p.state]).toLowerCase();
  return [place, ...saved.filter((p) => key(p) !== key(place))].slice(0, 3);
}

function fresh(saved: Place[]) {
  return { ...newDraft(new Date()), place: saved[0] ?? null };
}

interface Answers {
  draft: Draft;
  saved: Place[];
  restored: boolean;
}

export function NewPost({ online }: { online: boolean }) {
  const store = useStore();
  return <OpenForm key={store.accountId} store={store} online={online} />;
}

function OpenForm({ store, online }: { store: Store; online: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ store: Store; answers: Answers | null }>();
  useEffect(() => {
    let active = true;
    Promise.all([newPostDraft(store).load(), readKept(store, places, recent)]).then(
      ([draft, kept]) => {
        const saved = kept ?? [];
        if (active)
          setLoaded({
            store,
            answers: { draft: draft ?? fresh(saved), saved, restored: draft !== null },
          });
      },
      () => {
        if (active) setLoaded({ store, answers: null });
      },
    );
    return () => {
      active = false;
    };
  }, [store, attempt]);

  if (loaded?.store !== store) return <SkeletonRows count={2} label="Loading your quest" />;
  if (!loaded.answers)
    return (
      <LoadProblem
        what="your quest"
        onRetry={() => {
          setLoaded(undefined);
          setAttempt(attempt + 1);
        }}
      />
    );
  return <Form initial={loaded.answers} store={store} online={online} />;
}

function Form({ initial, store, online }: { initial: Answers; store: Store; online: boolean }) {
  const { colors } = useTheme();
  const toast = useToast();
  const slot = newPostDraft(store);
  const [answers, setAnswers] = useState(initial);
  const [clearing, setClearing] = useState(false);
  const [result, setResult] = useState<KeepResult>("saved");
  const [placeResult, setPlaceResult] = useState<KeepResult>("saved");
  const current = useRef(initial);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { draft, saved, restored } = answers;

  // The account database runs writes in order. Enqueue on the tap, even if we
  // leave immediately. Simply reopening must never renew the seven days.
  function change(patch: Partial<Draft>) {
    const next = { ...current.current, draft: { ...current.current.draft, ...patch } };
    void slot.save(next.draft).then(setResult);
    if (patch.place) {
      next.saved = remember(patch.place, next.saved);
      void keep(store, places, next.saved, lifetimeDays).then(setPlaceResult);
    }
    current.current = next;
    setAnswers(next);
  }

  async function reset() {
    setClearing(true);
    const outcome = await slot.clear();
    if (!mounted.current) return;
    setClearing(false);
    setResult(outcome);
    if (outcome !== "saved") return;
    current.current = { draft: fresh(saved), saved, restored: false };
    setAnswers(current.current);
    toast("Started over");
  }

  return (
    <View style={{ gap: 12 }}>
      {restored && (
        <View
          style={{
            backgroundColor: colors.accentSoft,
            borderRadius: 16,
            padding: 8,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
          }}
        >
          <Text kind="small" style={{ flex: 1 }}>
            This is the quest you didn’t finish.
          </Text>
          <Button
            kind="plain"
            size="small"
            label="Start over"
            isBusy={clearing}
            onPress={() => {
              void reset();
            }}
          />
        </View>
      )}
      {(result !== "saved" || placeResult !== "saved") && (
        <Text accessibilityRole="alert" kind="small">
          {result === "full" || placeResult === "full" ? words.phoneFull : words.actionFailed}
        </Text>
      )}
      {clearing ? (
        <SkeletonRows count={2} label="Starting over" />
      ) : (
        <>
          <JobFields draft={draft} onChange={change} />
          <WhenPlace
            accountId={store.accountId}
            draft={draft}
            saved={saved}
            online={online}
            onChange={change}
          />
        </>
      )}
    </View>
  );
}

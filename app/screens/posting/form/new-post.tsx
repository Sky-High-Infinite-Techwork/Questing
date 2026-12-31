import type { loadMyAccount } from "@questing/shared/actions/accounts";
import { jobPlace } from "@questing/shared/fields";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { z } from "zod";

import { keep, type KeepResult, readKept } from "../../../store/kept";
import type { Store } from "../../../store/people-store";
import { useStore } from "../../../store/use-kept";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { Sheet } from "../../../ui/sheet";
import { SkeletonRows } from "../../../ui/skeleton";
import { LoadProblem } from "../../../ui/states";
import { useToast } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { OptionsStep } from "../options/options-step";
import { Hiring } from "./hiring";
import { jobInstants } from "./job-days";
import { type Draft, hasSupportedChoices, newDraft, newPostDraft } from "./draft";
import { JobFields, validPay } from "./job-fields";
import type { Place } from "./place-lookup";
import { Preview } from "./preview";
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

export interface A17Standing {
  accountId: string;
  status: "allowed" | "paused" | "closed" | "unknown";
}

interface Incoming {
  accountId: string;
  // Stable across rerenders, distinct for each request to open a new post.
  requestId: string;
  draft: Draft;
  onDismiss: () => void;
}

interface IdCheck {
  account: Pick<z.output<typeof loadMyAccount.output>, "accountId" | "isIdVerified"> | null;
  /** Open the account sheet only. It owns dismissal and never receives the draft. */
  onVerifyId: () => void;
}

interface Entry {
  /** The route owner dismisses the form. Omit until a destination exists. */
  onClose?: (() => void) | undefined;
  idCheck?: IdCheck | undefined;
  incoming?: Incoming | undefined;
  online: boolean;
  standing: A17Standing | null;
  existing?: { accountId: string; questId: string; draft: Draft } | undefined;
}

export function NewPost({ online, standing, existing, incoming, idCheck, onClose }: Entry) {
  const store = useStore();
  // A17 owns the first-tap decision and stop screen, including offline.
  // Never mount the draft and recent-place loader on another account's decision.
  if (standing?.accountId !== store.accountId || standing.status !== "allowed") return null;
  // Existing quests have their own owner. Never restore, save or clear the new-post slot here.
  if (existing) {
    if (existing.accountId !== store.accountId) return null;
    if (!hasSupportedChoices(existing.draft))
      return <Text accessibilityRole="alert">{words.actionFailed}</Text>;
    return (
      <Form
        key={JSON.stringify([store.accountId, existing.questId])}
        initial={{ draft: existing.draft, saved: [], restored: false }}
        accountId={store.accountId}
        store={null}
        onClose={onClose}
        online={online}
      />
    );
  }
  if (incoming && incoming.accountId !== store.accountId) return null;
  return (
    <OpenForm
      key={JSON.stringify([store.accountId, incoming?.requestId])}
      store={store}
      online={online}
      onClose={onClose}
      incoming={incoming}
      idCheck={idCheck}
    />
  );
}

interface OpenProps extends Pick<Entry, "onClose"> {
  idCheck: IdCheck | undefined;
  store: Store;
  online: boolean;
  incoming: Incoming | undefined;
}

function OpenForm({ store, incoming, ...props }: OpenProps) {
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
  if (incoming)
    return <OpenIncoming store={store} incoming={incoming} initial={loaded.answers} {...props} />;
  return <Form initial={loaded.answers} accountId={store.accountId} store={store} {...props} />;
}

function OpenIncoming({
  store,
  incoming,
  initial,
  ...props
}: OpenProps & { incoming: Incoming; initial: Answers }) {
  const [choice, setChoice] = useState<Answers>();
  const [result, setResult] = useState<KeepResult>();
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);

  // Replace in one write. Clearing first would lose the old answers on a full phone.
  const [draft] = useState(incoming.draft);
  const start = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    void newPostDraft(store)
      .save(draft)
      .then((outcome) => {
        busy.current = false;
        setSaving(false);
        setResult(outcome);
        if (outcome === "saved") setChoice({ draft, saved: initial.saved, restored: false });
      });
  }, [store, draft, initial.saved]);

  useEffect(() => {
    if (!initial.restored) start();
  }, [initial.restored, start]);

  if (choice) return <Form initial={choice} accountId={store.accountId} store={store} {...props} />;
  const error = result === "full" ? words.phoneFull : words.actionFailed;
  if (!initial.restored && (!result || saving))
    return <SkeletonRows count={2} label="Loading your quest" />;
  return (
    <Sheet
      isOpen
      title={initial.restored ? "You have an unfinished quest." : error}
      {...(initial.restored ? { about: "Keep it, or start this one?" } : {})}
      onClose={() => {
        if (!busy.current) incoming.onDismiss();
      }}
    >
      {initial.restored && (
        <>
          {result && <Text accessibilityRole="alert">{error}</Text>}
          <Button
            label="Keep it"
            kind="plain"
            isBusy={saving}
            onPress={() => {
              if (!busy.current) setChoice(initial);
            }}
          />
        </>
      )}
      <Button
        label={initial.restored ? "Start this one" : "Try again"}
        isBusy={saving}
        onPress={start}
      />
    </Sheet>
  );
}

function Form({
  initial,
  accountId,
  store,
  online,
  idCheck,
  onClose,
}: Pick<Entry, "onClose"> & {
  idCheck?: IdCheck | undefined;
  initial: Answers;
  accountId: string;
  store: Store | null;
  online: boolean;
}) {
  const { colors } = useTheme();
  const toast = useToast();
  const slot = store && newPostDraft(store);
  const [answers, setAnswers] = useState(initial);
  const scroll = useRef<ScrollViewInstance>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [problem, setProblem] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [result, setResult] = useState<KeepResult>("saved");
  const [placeResult, setPlaceResult] = useState<KeepResult>("saved");
  const current = useRef(initial);
  const pending = useRef<Promise<KeepResult> | null>(null);
  const unsaved = useRef(false);
  const closeAfterSave = useRef<(() => void) | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { draft, saved, restored } = answers;
  const verified = idCheck?.account?.isIdVerified;

  function save(value: Draft) {
    if (!slot) return;
    const write = slot.save(value);
    pending.current = write;
    void write.then((outcome) => {
      if (pending.current !== write) return;
      pending.current = null;
      unsaved.current = outcome !== "saved";
      setResult(outcome);
      const dismiss = closeAfterSave.current;
      closeAfterSave.current = null;
      if (mounted.current && outcome === "saved") dismiss?.();
    });
  }

  // A later edit, reset or Continue cancels a close waiting on storage.
  // Retry a failed edit only. Closing an unchanged draft must not renew it.
  function close() {
    if (!onClose || closeAfterSave.current || clearing) return;
    if (!pending.current && unsaved.current) save(current.current.draft);
    if (pending.current) closeAfterSave.current = onClose;
    else onClose();
  }

  // The account database runs writes in order. Enqueue on the tap, even if we
  // leave immediately. Simply reopening must never renew the seven days.
  function change(patch: Partial<Draft>) {
    if (patch.day || patch.start || patch.place) setProblem("");
    const next = { ...current.current, draft: { ...current.current.draft, ...patch } };
    closeAfterSave.current = null;
    save(next.draft);
    if (store && patch.place) {
      next.saved = remember(patch.place, next.saved);
      void keep(store, places, next.saved, lifetimeDays).then(setPlaceResult);
    }
    current.current = next;
    setAnswers(next);
  }

  async function reset() {
    if (!slot) return;
    closeAfterSave.current = null;
    setClearing(true);
    const outcome = await slot.clear();
    if (!mounted.current) return;
    setClearing(false);
    setResult(outcome);
    if (outcome !== "saved") return;
    unsaved.current = false;
    current.current = { draft: fresh(saved), saved, restored: false };
    setAnswers(current.current);
    setStep(1);
    setAttempted(false);
    setProblem("");
    toast("Started over");
  }

  return (
    <ScrollView
      ref={scroll}
      key={step}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 12 }}
    >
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
      ) : step === 3 && draft.jobType ? (
        <>
          <Text kind="small">Step 3 of 3</Text>
          <Preview draft={draft} jobType={draft.jobType} />
          {/* Only an explicit negative for this account can open the sheet.
              A verified answer is not permission to submit from this form. */}
          {idCheck?.account?.accountId === accountId && verified === false && (
            <Button
              label={draft.kind === "paid" ? "Post quest" : "Post help request"}
              isReady={online}
              {...(!online && { note: words.needsSignal })}
              onPress={() => {
                if (online) idCheck.onVerifyId();
              }}
            />
          )}
          <Button
            label="Back"
            kind="plain"
            onPress={() => {
              setStep(2);
            }}
          />
        </>
      ) : step === 2 && draft.jobType ? (
        <>
          <Text kind="small">Step 2 of 3</Text>
          <OptionsStep
            job={{ jobType: draft.jobType, kind: draft.kind, hiringMode: draft.hiringMode }}
            options={draft.options}
            onChange={(patch) => {
              change({ options: { ...current.current.draft.options, ...patch } });
            }}
          />
          <Button
            label="Continue"
            onPress={() => {
              setStep(3);
            }}
          />
          <Button
            label="Back"
            kind="plain"
            onPress={() => {
              setStep(1);
            }}
          />
        </>
      ) : (
        <>
          <View
            style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
          >
            {onClose && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={close}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: colors.line,
                  backgroundColor: colors.surface,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Svg width={18} height={18} viewBox="0 0 24 24">
                  <Path
                    d="M6 6l12 12M18 6 6 18"
                    stroke={colors.ink}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                  />
                </Svg>
              </Pressable>
            )}
            <Text kind="small">Step 1 of 3</Text>
          </View>
          <JobFields draft={draft} onChange={change} attempted={attempted} />
          <WhenPlace
            accountId={accountId}
            draft={draft}
            saved={saved}
            online={online}
            onChange={change}
          />
          <Hiring draft={draft} onChange={change} />
          {problem && <Text accessibilityRole="alert">{problem}</Text>}
          <Button
            label="Continue"
            onPress={() => {
              closeAfterSave.current = null;
              setAttempted(true);
              if (!draft.title.trim() || !draft.jobType || !validPay(draft)) {
                scroll.current?.scrollTo({ y: 0 });
                return;
              }
              if (Date.parse(jobInstants(draft).startsAt) <= Date.now()) {
                setProblem("The start time passed. Pick a new time.");
                return;
              }
              if (!draft.place) {
                setProblem("Add the address");
                return;
              }
              setProblem("");
              setAttempted(false);
              setStep(2);
            }}
          />
        </>
      )}
    </ScrollView>
  );
}

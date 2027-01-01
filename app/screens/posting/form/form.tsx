// The three steps of a post, and the last button. What the button does is its owner's:
// ../post-quest.tsx sends a post, and edit-quest.tsx saves one that is already up.
import type { loadMyAccount } from "@questing/shared/actions/accounts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type ScrollViewInstance, View } from "react-native";
import type { z } from "zod";

import type { KeepResult } from "../../../store/kept";
import type { Store } from "../../../store/people-store";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { SkeletonRows } from "../../../ui/skeleton";
import { useToast } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { OptionsStep } from "../options/options-step";
import { type Draft, newPostDraft } from "./draft";
import { announceStep, FormFrame, type Step } from "./form-frame";
import { Hiring } from "./hiring";
import { jobInstants } from "./job-days";
import { JobFields, validPay } from "./job-fields";
import { keepLocked } from "./locks";
import type { Place } from "./place-lookup";
import { fresh, keepPlaces, remember } from "./places";
import { Preview } from "./preview";
import { WhenPlace } from "./when-place";

export interface Answers {
  draft: Draft;
  saved: Place[];
  /** It was left on the phone unfinished. */
  restored: boolean;
}

interface IdCheck {
  /** Null until the phone knows. */
  account: Pick<z.output<typeof loadMyAccount.output>, "accountId" | "isIdVerified"> | null;
  /** Opens the check over the form. Once it passes, the post goes out by itself. */
  onVerifyId: () => void;
}

export interface FormLinks {
  onClose?: (() => void) | undefined;
  /** Not needed for a quest that is already up. */
  idCheck?: IdCheck | undefined;
  online: boolean;
  /**
   * The last button. Null once it worked, and then this screen is on its way out. Otherwise what to
   * tell the person. Never rejects.
   */
  onSend: (draft: Draft) => Promise<string | null>;
}

interface Props extends FormLinks {
  initial: Answers;
  store: Store;
  /** Only a new post is kept on the phone while it is being written. */
  isNew: boolean;
  /** Set for a quest that is already up. */
  posted: { hasOffers: boolean } | null;
}

const startPassedWords = "That start time has passed. Pick a new one.";

const startsTooSoon = (draft: Draft) => Date.parse(jobInstants(draft).startsAt) <= Date.now();

export function Form({ initial, store, isNew, posted, online, idCheck, onClose, onSend }: Props) {
  const { accountId } = store;
  const { colors } = useTheme();
  const toast = useToast();
  const slot = isNew ? newPostDraft(store) : null;
  const [answers, setAnswers] = useState(initial);
  const scroll = useRef<ScrollViewInstance>(null);
  const [step, setStep] = useState<Step>(1);
  const [problem, setProblem] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [result, setResult] = useState<KeepResult>("saved");
  const [placeResult, setPlaceResult] = useState<KeepResult>("saved");
  const [isSending, setIsSending] = useState(false);
  const [sendProblem, setSendProblem] = useState("");
  const current = useRef(initial);
  const pending = useRef<Promise<KeepResult> | null>(null);
  const unsaved = useRef(false);
  const closeAfterSave = useRef<(() => void) | null>(null);
  /** They pressed Post, and only the ID check is left. */
  const postsOnceChecked = useRef(false);
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { saved, restored } = answers;
  const lock = posted && { first: initial.draft, hasOffers: posted.hasOffers };
  const draft = lock ? keepLocked(answers.draft, lock) : answers.draft;
  const account = idCheck?.account?.accountId === accountId ? idCheck.account : null;
  const isVerified = account?.isIdVerified;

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
    if (patch.place) {
      next.saved = remember(patch.place, next.saved);
      void keepPlaces(store, next.saved).then(setPlaceResult);
    }
    current.current = next;
    setAnswers(next);
  }

  function goTo(next: Step) {
    postsOnceChecked.current = false;
    setSendProblem("");
    setStep(next);
    announceStep(next);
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
    setAttempted(false);
    setProblem("");
    toast("Started over");
  }

  /** A quest that is up keeps its time, even once it has passed. Only a new time is checked. */
  function hasStartPassed() {
    const { day, start } = initial.draft;
    const isSameTime = posted !== null && draft.day === day && draft.start === start;
    return !isSameTime && startsTooSoon(draft);
  }

  /** Time goes by while someone fills in the steps, or while they do the ID check. */
  async function send() {
    if (sending.current) return;
    postsOnceChecked.current = false;
    setSendProblem("");
    if (hasStartPassed()) {
      goTo(1);
      setProblem(startPassedWords);
      toast(startPassedWords, "heads up");
      return;
    }
    if (!posted && !isVerified) {
      postsOnceChecked.current = true;
      idCheck?.onVerifyId();
      return;
    }
    sending.current = true;
    setIsSending(true);
    const failure = await onSend(draft);
    // Once it worked the button stays busy until the next screen covers this one.
    if (failure === null || !mounted.current) return;
    sending.current = false;
    setIsSending(false);
    setSendProblem(failure);
  }

  const sendOnceChecked = useEffectEvent(() => {
    if (postsOnceChecked.current) void send();
  });
  useEffect(() => {
    if (isVerified) sendOnceChecked();
  }, [isVerified]);

  // A checked person can post with no signal, because the post waits on the phone. The check itself
  // and a change to a quest that is up both need one.
  const canSend = online || (!posted && isVerified === true);
  const isFindingOut = !posted && online && isVerified === undefined;
  const postWords = draft.kind === "paid" ? "Post quest" : "Post help request";

  return (
    <FormFrame
      step={step}
      scrollRef={scroll}
      isStuck={isSending || clearing}
      onClose={onClose && close}
      {...(step > 1 && {
        onBack: () => {
          goTo(step === 3 ? 2 : 1);
        },
      })}
    >
      {step === 1 && (
        <View style={{ gap: 4 }}>
          <Text kind="screenTitle" accessibilityRole="header">
            {posted ? "Edit quest" : "Post a quest"}
          </Text>
          <Text color="muted">
            {posted
              ? "You can change almost anything until you pick someone."
              : "Neighbors nearby see it right away."}
          </Text>
        </View>
      )}
      {step === 1 && restored && (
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
      {posted?.hasOffers && (
        <View
          style={{
            padding: 12,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.line,
            backgroundColor: colors.surfaceSoft,
          }}
        >
          <Text kind="small" accessibilityLiveRegion="polite">
            People have already offered on this. How it’s paid, how workers get it and the
            background check stay as they are.
          </Text>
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
          <Preview draft={draft} jobType={draft.jobType} />
          {sendProblem !== "" && (
            <Text accessibilityRole="alert" color="danger" style={{ textAlign: "center" }}>
              {sendProblem}
            </Text>
          )}
          <Button
            label={isSending ? words.sending : posted ? "Save changes" : postWords}
            isBusy={isSending || isFindingOut}
            isReady={canSend}
            {...(!canSend && { note: words.needsSignal })}
            onPress={() => {
              if (canSend) void send();
            }}
          />
        </>
      ) : step === 2 && draft.jobType ? (
        <>
          <OptionsStep
            job={{ jobType: draft.jobType, kind: draft.kind, hiringMode: draft.hiringMode }}
            options={draft.options}
            alreadyAsksForVideo={posted !== null && initial.draft.options.proof.video}
            hasOffers={posted?.hasOffers ?? false}
            onChange={(patch) => {
              change({ options: { ...current.current.draft.options, ...patch } });
            }}
          />
          <Button
            label="Continue"
            onPress={() => {
              goTo(3);
            }}
          />
        </>
      ) : (
        <>
          <JobFields draft={draft} onChange={change} posted={lock} attempted={attempted} />
          <WhenPlace
            accountId={accountId}
            draft={draft}
            saved={saved}
            online={online}
            onChange={change}
          />
          <Hiring draft={draft} onChange={change} posted={lock} />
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
              if (hasStartPassed()) {
                setProblem(startPassedWords);
                return;
              }
              if (!draft.place) {
                setProblem("Add the address");
                return;
              }
              setProblem("");
              setAttempted(false);
              goTo(2);
            }}
          />
        </>
      )}
    </FormFrame>
  );
}

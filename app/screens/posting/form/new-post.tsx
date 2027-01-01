// Opens the form for a new post: the one they didn't finish, one another screen started, or an
// empty one. It also opens a quest that exists, which never touches the unfinished one.
import { useCallback, useEffect, useRef, useState } from "react";

import { type KeepResult, readKept } from "../../../store/kept";
import type { Store } from "../../../store/people-store";
import { useStore } from "../../../store/use-kept";
import { Text } from "../../../theme/text";
import { Button } from "../../../ui/button";
import { Sheet } from "../../../ui/sheet";
import { SkeletonRows } from "../../../ui/skeleton";
import { LoadProblem } from "../../../ui/states";
import { words } from "../../../ui/words";
import { type Draft, hasSupportedChoices, newPostDraft } from "./draft";
import { type Answers, Form, type FormLinks } from "./form";
import { FormFrame } from "./form-frame";
import { fresh, places, recent } from "./places";

interface Incoming {
  accountId: string;
  // Stable across rerenders, distinct for each request to open a new post.
  requestId: string;
  draft: Draft;
  onDismiss: () => void;
}

interface Existing {
  accountId: string;
  /** The quest's id, or a name for a post that is still on this phone. */
  id: string;
  draft: Draft;
  /** Null for a post that never went up, so everything in it can change. */
  posted: { hasOffers: boolean } | null;
  /** What they already changed in it, on the screen before this one. */
  changes?: Partial<Draft> | undefined;
}

interface Entry extends FormLinks {
  incoming?: Incoming | undefined;
  existing?: Existing | undefined;
}

export function NewPost({ existing, incoming, ...form }: Entry) {
  const store = useStore();
  const owner = existing ?? incoming;
  if (owner && owner.accountId !== store.accountId) return null;
  return (
    <OpenForm
      key={JSON.stringify([store.accountId, existing?.id, incoming?.requestId])}
      store={store}
      existing={existing}
      incoming={incoming}
      {...form}
    />
  );
}

interface OpenProps extends FormLinks {
  store: Store;
}

function OpenForm({ store, existing, incoming, ...props }: OpenProps & Entry) {
  const { onClose } = props;
  // The answers a person opened the form with. They never change under what the person types.
  const [opened] = useState(existing?.draft);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ store: Store; answers: Answers | null }>();
  useEffect(() => {
    let active = true;
    // A quest that exists never opens the unfinished new one.
    const loadDraft = opened ? Promise.resolve(opened) : newPostDraft(store).load();
    Promise.all([loadDraft, readKept(store, places, recent)]).then(
      ([draft, kept]) => {
        const saved = kept ?? [];
        if (active)
          setLoaded({
            store,
            answers: {
              draft: draft ?? fresh(saved),
              saved,
              restored: !opened && draft !== null,
            },
          });
      },
      () => {
        if (active) setLoaded({ store, answers: null });
      },
    );
    return () => {
      active = false;
    };
  }, [store, attempt, opened]);

  if (loaded?.store !== store) return <Loading onClose={onClose} />;
  if (!loaded.answers)
    return (
      <FormFrame onClose={onClose}>
        <LoadProblem
          what="your quest"
          onRetry={() => {
            setLoaded(undefined);
            setAttempt(attempt + 1);
          }}
        />
      </FormFrame>
    );
  if (existing && !hasSupportedChoices(existing.draft))
    return (
      <FormFrame onClose={onClose}>
        <Text accessibilityRole="alert">{words.actionFailed}</Text>
      </FormFrame>
    );
  if (incoming)
    return <OpenIncoming store={store} incoming={incoming} initial={loaded.answers} {...props} />;
  return (
    <Form
      initial={loaded.answers}
      store={store}
      isNew={!existing}
      posted={existing?.posted ?? null}
      changes={existing?.changes}
      {...props}
    />
  );
}

function Loading({ onClose }: Pick<FormLinks, "onClose">) {
  return (
    <FormFrame onClose={onClose}>
      <SkeletonRows count={2} label="Loading your quest" />
    </FormFrame>
  );
}

function OpenIncoming({
  store,
  incoming,
  initial,
  ...props
}: OpenProps & { incoming: Incoming; initial: Answers }) {
  // The unfinished one can be this very post, opened before. Then there is nothing to ask.
  const isSame =
    initial.restored &&
    incoming.draft.extraWorkId !== null &&
    initial.draft.extraWorkId === incoming.draft.extraWorkId;
  const [choice, setChoice] = useState(isSame ? initial : undefined);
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

  if (choice) return <Form initial={choice} store={store} isNew posted={null} {...props} />;
  const error = result === "full" ? words.phoneFull : words.actionFailed;
  if (!initial.restored && (!result || saving)) return <Loading onClose={incoming.onDismiss} />;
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

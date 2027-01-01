// Posts a quest. It goes out through the outbox, so it is safe on the phone with no signal. It also
// opens a post that hasn't gone out yet, to change it and send it again.
import type { ActionResult } from "@questing/shared/action";
import type { loadMyAccount } from "@questing/shared/actions/accounts";
import { postQuest, type QuestDetails } from "@questing/shared/actions/posting";
import { useEffect, useRef, useState } from "react";

import { useRead } from "../../../data/use-read";
import type { Outbox } from "../../../outbox/outbox";
import { isOnItsWay, type Waiting } from "../../../outbox/states";
import { useOutbox, useWaiting } from "../../../outbox/use-outbox";
import { useStore } from "../../../store/use-kept";
import { Text } from "../../../theme/text";
import { useToast } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { type Draft, newPostDraft } from "./draft";
import { extraJobDraft } from "./extra-job";
import type { ExtraJob } from "./extra-job-facts";
import type { FormLinks } from "./form";
import { FormFrame } from "./form-frame";
import { NewPost } from "./new-post";
import { fromQuest, toQuest } from "./to-quest";

type Account = Extract<ActionResult<typeof loadMyAccount>, { ok: true }>["data"];

interface Props {
  /** A post still on this phone, to change it. Without one, this is a new post. */
  outboxId?: number | undefined;
  /** What the sign-in already knows, until the saved answer opens. */
  account: Account | null;
  /** Extra work someone said no to, to post as its own quest. */
  extraWork?: ExtraJob | undefined;
  /** A quest that ended, to post again. */
  again?: Draft | undefined;
  onClose: () => void;
  onPosted: (posted: { outboxId: number; quest: QuestDetails; names: readonly string[] }) => void;
  onVerifyId: () => void;
}

export function PostQuest(props: Props) {
  const { outboxId, account, extraWork, again, onClose, onPosted, onVerifyId } = props;
  const read = useRead("loadMyAccount", {});
  const store = useStore();
  const outbox = useOutbox();
  const [incoming] = useState(() => {
    const draft = again ?? (extraWork && extraJobDraft(extraWork, new Date()));
    return (
      draft && {
        accountId: store.accountId,
        requestId: draft.extraWorkId ?? draft.postKey,
        draft,
        onDismiss: onClose,
      }
    );
  });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const hasNoSignal =
    (read.status === "ready" && read.update === "noSignal") ||
    (read.status === "failed" && read.why === "noSignal");
  const form = {
    online: !hasNoSignal,
    onClose,
    idCheck: { account: read.status === "ready" ? read.data : account, onVerifyId },
  };

  async function showPosted(id: number, quest: QuestDetails) {
    await firstTry(outbox, id);
    // Someone who already left gets no screen they didn't ask for. The post is on their quests.
    if (mounted.current) onPosted({ outboxId: id, quest, names: [] });
  }

  if (outboxId !== undefined)
    return <FixPost outboxId={outboxId} form={form} onSaved={showPosted} />;

  async function post(draft: Draft) {
    const quest = toQuest(draft);
    if (!quest) return words.actionFailed;
    const saved = await outbox.enqueue(
      "postQuest",
      { postKey: draft.postKey, quest, fromExtraWorkId: draft.extraWorkId },
      {
        questId: null,
        words: { name: "your quest" },
        refreshes: draft.extraWorkId === null ? ["listMyPosts"] : ["listMyPosts", "loadMyPost"],
      },
    );
    if (!saved.ok) return saved.why === "full" ? words.phoneFull : words.sendFailed;
    // It is safe in the outbox now. If this fails, the old draft still has the same key, so posting
    // it again can't make a second quest.
    await newPostDraft(store).clear();
    await showPosted(saved.id, quest);
    return null;
  }

  return <NewPost {...form} incoming={incoming} onSend={post} />;
}

interface FixProps {
  outboxId: number;
  form: Omit<FormLinks, "onSend" | "onClose"> & { onClose: () => void };
  onSaved: (outboxId: number, quest: QuestDetails) => Promise<void>;
}

const hasGone = (waiting: Waiting | undefined) => !waiting || waiting.state.at === "sent";

function FixPost({ outboxId, form, onSaved }: FixProps) {
  const { onClose } = form;
  const outbox = useOutbox();
  const toast = useToast();
  const { accountId } = useStore();
  const waiting = useWaiting({ action: "postQuest" }).find(({ id }) => id === outboxId);
  const canChange = waiting !== undefined && !hasGone(waiting) && !isOnItsWay(waiting);
  // Once it is open, a try in the background must not take the form away from someone typing.
  const [opened, setOpened] = useState(() => (canChange ? open(waiting) : undefined));
  if (opened === undefined && canChange) setOpened(open(waiting));

  if (!opened)
    return (
      <FormFrame onClose={onClose}>
        <Text accessibilityRole="alert">
          {opened === null
            ? words.actionFailed
            : hasGone(waiting)
              ? words.alreadySent
              : words.checking}
        </Text>
      </FormFrame>
    );

  async function saveAndSend(draft: Draft) {
    const quest = toQuest(draft);
    if (!quest) return words.actionFailed;
    const input = { postKey: draft.postKey, quest, fromExtraWorkId: draft.extraWorkId };
    const outcome = await outbox.change(outboxId, "postQuest", input);
    if (outcome === "too late") {
      toast(words.alreadySent, "heads up");
      onClose();
      return null;
    }
    if (outcome !== "saved") return outcome === "full" ? words.phoneFull : words.sendFailed;
    await onSaved(outboxId, quest);
    return null;
  }

  return (
    <NewPost
      {...form}
      existing={{ accountId, id: `outbox ${String(outboxId)}`, draft: opened, posted: null }}
      onSend={saveAndSend}
    />
  );
}

/** Null when this app can't read it, or can't show all of it. */
function open(waiting: Waiting): Draft | null {
  const post = postQuest.input.safeParse(waiting.input).data;
  if (!post) return null;
  return fromQuest(post.quest, { postKey: post.postKey, extraWorkId: post.fromExtraWorkId });
}

/** Long enough for a slow signal. After it, the next screen says it is still sending. */
const LONGEST_FIRST_TRY_MS = 8_000;

/** Comes back once the first try has an answer, or there is no signal to try with. */
function firstTry(outbox: Outbox, id: number): Promise<void> {
  return new Promise((done) => {
    const stop = outbox.subscribe(check);
    const timer = setTimeout(finish, LONGEST_FIRST_TRY_MS);
    check();

    function finish() {
      clearTimeout(timer);
      stop();
      done();
    }
    function check() {
      const at = outbox.list().find((each) => each.id === id)?.state.at;
      const isTrying = at === "sending" || (at === "waiting" && !outbox.hasNoSignal());
      if (!isTrying) finish();
    }
  });
}

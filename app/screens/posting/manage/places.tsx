// The empty places on Your post that later sections fill. An empty place shows nothing.
// To fill one, put your part here in place of `empty`, in a small PR of your own.
import type { loadMyPost } from "@questing/shared/actions/posting";
import type { ReactNode } from "react";
import type { z } from "zod";

import { Empty } from "../../../ui/states";

export type MyPost = z.output<typeof loadMyPost.output>;
type Place = (props: { post: MyPost }) => ReactNode;

const empty: Place = () => null;

export const places = {
  /** posting P12: the photos, under the title, day and pay. */
  Photos: empty,
  /** hiring: who offered, or who is on the way, while nobody is booked. */
  Offers: NoOffers,
  /** payments: what is wrong with the card, and the way to fix it, while the quest is private. */
  CardProblem: empty,
  /** live-work L5: the worker didn't show up, above the locked terms. */
  NoShow: empty,
  /** live-work and disputes: the proof, the fix they asked for, or the problem they reported. */
  AfterWork: empty,
  /** live-work L5, when a person canceled it: who canceled and what happens to the money. */
  Canceled: empty,
  /** live-work L5: the Cancel button and its words, under everything else. */
  Cancel: empty,
};

function NoOffers({ post: { quest, waitingOffers } }: { post: MyPost }) {
  if (waitingOffers > 0)
    return <Empty title={waitingOffers === 1 ? "1 offer" : `${String(waitingOffers)} offers`} />;
  return (
    <Empty
      title={
        quest.hiring.mode === "apply" ? "No one has applied yet." : "No one is on the way yet."
      }
      // Until it goes public, only the people who were picked can see it.
      {...(quest.audience.kind === "everyone" && { about: "Neighbors nearby can see it." })}
    />
  );
}

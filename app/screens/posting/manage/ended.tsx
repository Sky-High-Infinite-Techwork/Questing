// What Your post says once a post with nobody booked ended by itself: why, what happens to the card,
// and the way to post it again.
import type { EndedBecause } from "@questing/shared/choices";

import { Text } from "../../../theme/text";
import { Button } from "../../../ui/button";
import { Card } from "./card";
import type { MyPost } from "./places";

interface Props {
  post: MyPost;
  because: EndedBecause;
  onPostAgain: () => void;
}

const hidden = "Neighbors can’t see it anymore";

// SIGN-OFF S6: "booked" took the place of "hired" in the first two.
const reasons = {
  expired: {
    title: "This quest expired",
    lines: ["It was up for 30 days and nobody was booked", hidden],
  },
  job_passed: {
    title: "This quest expired",
    lines: ["The day passed and nobody was booked", hidden],
  },
  account_closed: {
    title: "This quest came down",
    lines: ["It came down when your account was closed."],
  },
} satisfies Record<EndedBecause, { title: string; lines: string[] }>;

export function Ended({ post, because, onPostAgain }: Props) {
  return (
    <>
      <Card {...reasons[because]} color="help" icon="info" hasOutline />
      <CardBack cardBack={post.cardBack ?? null} />
      <Button label="Post it again" onPress={onPostAgain} />
      {because !== "account_closed" && (
        <Text kind="small" color="muted">
          {post.quest.kind === "paid"
            ? "More people may offer if you raise the pay or change the day."
            : "More people may offer if you change the day."}
        </Text>
      )}
    </>
  );
}

/** A help request has no card, so it shows nothing. */
function CardBack({ cardBack }: { cardBack: NonNullable<MyPost["cardBack"]> | null }) {
  switch (cardBack) {
    case null:
      return null;
    case "done":
      return (
        <Card
          title="Your card is all clear"
          color="good"
          icon="check"
          hasOutline
          lines={["You pay nothing for this quest", "Anything held or charged went back in full"]}
        />
      );
    case "on_its_way":
      return (
        <Card
          title="Your card"
          color="accentText"
          icon="check"
          lines={[
            "You pay nothing for this quest",
            { words: "Anything held or charged goes back in full", icon: "clock" },
          ]}
          about="Your bank decides how soon it shows. We’ll tell you when Stripe has sent it."
        />
      );
  }
}

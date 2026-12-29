// A list of posts that comes a page at a time. The next page loads when the person asks for it.
import type { PostCard } from "@questing/shared/actions/posting";
import { type ReactNode, useState } from "react";

import { useRead } from "../../data/use-read";
import { Button } from "../../ui/button";
import { Bone, Skeleton } from "../../ui/skeleton";
import { LoadProblem } from "../../ui/states";

interface Page {
  posts: readonly PostCard[];
  nextCursor: string | null;
}

interface Props {
  page: Page;
  show: "active" | "finished";
  /** Draws the posts of one page. */
  children: (posts: readonly PostCard[]) => ReactNode;
}

export function Pages({ page: { posts, nextCursor }, show, children }: Props) {
  const [isMore, setIsMore] = useState(false);
  return (
    <>
      {children(posts)}
      {nextCursor !== null &&
        (isMore ? (
          <NextPage cursor={nextCursor} show={show}>
            {children}
          </NextPage>
        ) : (
          <Button
            label="Show more"
            kind="second"
            onPress={() => {
              setIsMore(true);
            }}
          />
        ))}
    </>
  );
}

function NextPage({ cursor, show, children }: Omit<Props, "page"> & { cursor: string }) {
  const { onPull, ...read } = useRead("listMyPosts", { show, cursor });
  switch (read.status) {
    case "ready":
      return (
        <Pages page={read.data} show={show}>
          {children}
        </Pages>
      );
    case "failed":
    case "gone":
      return <LoadProblem what="the rest of your quests" onRetry={onPull} />;
    default:
      return (
        <Skeleton label="Loading more">
          <Bone height={132} radius={20} />
        </Skeleton>
      );
  }
}

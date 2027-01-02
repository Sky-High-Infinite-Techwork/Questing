// The names of every screen a person can go to, and what each one needs to open.
// It holds only types, so a screen can use it without importing the screens beside it.
import type { QuestDetails } from "@questing/shared/actions/posting";
import type { NavigatorScreenParams } from "@react-navigation/native";

import type { ExtraJob } from "../screens/posting/form/extra-job-facts";

export type TabRoutes = {
  Home: undefined;
  Map: undefined;
  /** Without a side, it opens on Working. */
  Quests: { side: "working" | "posted" } | undefined;
  Profile: undefined;
};

export type TabName = keyof TabRoutes;

/** Every screen besides the tabs opens over them, which hides the tab bar. */
export type Routes = {
  Tabs: NavigatorScreenParams<TabRoutes> | undefined;
  Quest: { questId: string };
  /**
   * With an id, it opens that post, which is still in this phone's outbox. With extra work someone
   * said no to, it starts a post for that. With a quest to post again, it starts with its answers.
   */
  PostQuest: { outboxId: number } | { extraWork: ExtraJob } | { againId: string } | undefined;
  /** The form puts this in its own place, so Back never returns to a form that was sent. */
  QuestPosted: { outboxId: number; quest: QuestDetails; names: readonly string[] };
  /** The poster's own post. `pickTime` opens it on its day and time. */
  YourPost: { questId: string; pickTime?: true };
  VerifyId: undefined;
};

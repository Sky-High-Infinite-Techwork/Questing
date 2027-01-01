// The names of every screen a person can go to, and what each one needs to open.
// It holds only types, so a screen can use it without importing the screens beside it.
import type { NavigatorScreenParams } from "@react-navigation/native";

export type TabName = "Home" | "Map" | "Quests" | "Profile";

/** Every screen besides the tabs opens over them, which hides the tab bar. */
export type Routes = {
  Tabs: NavigatorScreenParams<Record<TabName, undefined>> | undefined;
  PostQuest: undefined;
  VerifyId: undefined;
  /** Why an account is paused or closed. */
  Account: undefined;
};

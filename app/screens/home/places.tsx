// What Home shows around its next step, from top to bottom. Each section fills its own place with one
// line here, and keeps the piece itself in its own folder. An empty place shows nothing.
import { type NavigationProp, useNavigation } from "@react-navigation/native";
import type { ComponentType } from "react";

import type { ActionName } from "../../actions/contracts";
import type { Routes } from "../../shell/routes";
import { StandingRow } from "../accounts/standing/standing-row";
import { PostQuest } from "./post-quest";

interface Place {
  /** Shows its own loading, empty and no-signal states. Nothing at all is fine too. */
  readonly Show: ComponentType;
  /** What it loads, so pulling Home down loads it again. */
  readonly reads?: readonly ActionName[];
}
type Places<Name extends string> = Readonly<Record<Name, Place | null>>;

export const above: Places<"accountStopped"> = {
  accountStopped: { Show: AccountStopped },
};

export const below: Places<"currentJob" | "regular" | "yourPosts" | "nearYou"> = {
  currentJob: null,
  regular: null,
  yourPosts: { Show: PostQuest },
  nearYou: null,
};

export function readsOfPlaces(): ActionName[] {
  return [...Object.values(above), ...Object.values(below)].flatMap((place) => place?.reads ?? []);
}

/** Home loads the account already, so this has no reads of its own. */
function AccountStopped() {
  const navigation = useNavigation<NavigationProp<Routes>>();
  return (
    <StandingRow
      onSeeWhy={() => {
        navigation.navigate("Account");
      }}
    />
  );
}

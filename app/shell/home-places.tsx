// What fills Home's places. Each section fills its own with one line here, and keeps the piece itself
// in its own folder.
import { type NavigationProp, useNavigation } from "@react-navigation/native";

import { StandingRow } from "../screens/accounts/standing/standing-row";
import type { Places } from "../screens/home/places";
import { PostQuest } from "../screens/home/post-quest";
import type { Routes } from "./routes";

export const homePlaces: Places = {
  above: {
    accountStopped: { Show: AccountStopped },
  },
  below: {
    currentJob: null,
    regular: null,
    yourPosts: { Show: PostQuest },
    nearYou: null,
  },
};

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

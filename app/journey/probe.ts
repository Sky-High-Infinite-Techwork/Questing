// Only for the simulated phone run, and never in any other build. It shows the run that this app
// has the right commit, and whether it can reach the server.
import Constants from "expo-constants";
import { AppState } from "react-native";

import { note } from "./trace";

const { commit, serverUrl } = Constants.expoConfig?.extra as { commit: string; serverUrl: string };

function askForCommit() {
  // With no signal there is no answer, and the app must carry on as if nothing happened.
  fetch(`${serverUrl}/build`, { headers: { "x-questing-app-commit": commit } }).catch(() => null);
}

askForCommit();
AppState.addEventListener("change", (state) => {
  note(`app is ${state}`);
  if (state === "active") askForCommit();
});

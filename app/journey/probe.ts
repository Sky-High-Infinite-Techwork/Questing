// Only for the simulated phone run, and never in any other build. It shows the run that this app
// has the right commit, and whether it can reach the server.
import Constants from "expo-constants";
import { AppState } from "react-native";

const { commit, serverUrl } = Constants.expoConfig?.extra as { commit: string; serverUrl: string };

function askForCommit() {
  // With no signal there is no answer, and the app must carry on as if nothing happened.
  fetch(`${serverUrl}/build`, { headers: { "x-questing-app-commit": commit } }).catch(() => null);
}

askForCommit();
AppState.addEventListener("change", (state) => {
  if (state === "active") askForCommit();
});

// Temporary (PR 309): shows whether the app's own program keeps running. It comes out before the merge.
const opened = Date.now();
setInterval(() => {
  const at = Math.round((Date.now() - opened) / 1000);
  fetch(`${serverUrl}/alive-${String(at)}`).catch(() => null);
}, 4000);

// The moments when asking the server is worth another try: the app comes to the front, or a network is back.
import { addNetworkStateListener, type NetworkState } from "expo-network";
import { AppState } from "react-native";

/** Returns what stops it. */
export function onGoodMoment(tryNow: () => void): () => void {
  const app = AppState.addEventListener("change", (state) => {
    if (state === "active") tryNow();
  });

  let last: NetworkState = {};
  const network = addNetworkStateListener((now) => {
    // A phone reports the same network many times. Only a new one is worth a try.
    const isNew = now.isConnected === true && (!last.isConnected || now.type !== last.type);
    last = now;
    if (isNew) tryNow();
  });

  return () => {
    app.remove();
    network.remove();
  };
}

// Starts the phone app.
import { registerRootComponent } from "expo";

import App from "./App";

registerRootComponent(App);

// Left out of the app when this is off, so a normal build never holds the probe.
if (process.env.EXPO_PUBLIC_QUESTING_JOURNEY === "1") void import("./journey/probe");

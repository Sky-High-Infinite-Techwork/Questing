// Starts the phone app.
import { registerRootComponent } from "expo";
import { lazy } from "react";

import App from "./App";

// The gallery of shared parts opens in place of the app. A normal build never holds it.
registerRootComponent(
  process.env.EXPO_PUBLIC_QUESTING_GALLERY === "1"
    ? lazy(() => import("./ui/gallery/gallery"))
    : App,
);

// Left out of the app when this is off, so a normal build never holds the probe.
if (process.env.EXPO_PUBLIC_QUESTING_JOURNEY === "1") void import("./journey/probe");

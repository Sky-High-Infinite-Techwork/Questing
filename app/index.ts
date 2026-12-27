// Starts the phone app.
import { registerRootComponent } from "expo";
import { lazy } from "react";

import App from "./App";

// Each of these opens in place of the app, and only in its own build. A normal build holds neither.
// The phone run's one is the app itself, with a test screen the run can ask for.
registerRootComponent(
  process.env.EXPO_PUBLIC_QUESTING_GALLERY === "1"
    ? lazy(() => import("./ui/gallery/gallery"))
    : process.env.EXPO_PUBLIC_QUESTING_JOURNEY === "1"
      ? lazy(() => import("./journey/journey-app"))
      : App,
);

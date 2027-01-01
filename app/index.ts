// Starts the phone app.
import { registerRootComponent } from "expo";
import { createElement, lazy } from "react";

import App from "./App";
import { countUnsent } from "./outbox/things";
import { setUpWakeUps } from "./outbox/while-closed";
import { serverUrl } from "./server-url";
import { findOutbox } from "./session/joined/while-away";
import { createPeopleStore } from "./store/people-store";

const isGallery = process.env.EXPO_PUBLIC_QUESTING_GALLERY === "1";
const isJourney = process.env.EXPO_PUBLIC_QUESTING_JOURNEY === "1";

/** The screens and the wake-ups use this one together. */
const people = createPeopleStore(countUnsent);
// The phone can wake the app with no screens, so this can't wait for them. The phone run sets up its own.
if (!isGallery && !isJourney) setUpWakeUps(() => findOutbox(people, serverUrl));

// Each of these opens in place of the app, and only in its own build. A normal build holds neither.
// The phone run's one is the app itself, with a test screen the run can ask for.
registerRootComponent(
  process.env.EXPO_PUBLIC_QUESTING_GALLERY === "1"
    ? lazy(() => import("./ui/gallery/gallery"))
    : process.env.EXPO_PUBLIC_QUESTING_JOURNEY === "1"
      ? lazy(() => import("./journey/journey-app"))
      : () => createElement(App, { phonePeople: people }),
);

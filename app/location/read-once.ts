// Reads where the phone is, once, when someone taps something that needs it. Nothing here keeps
// watching, saves the reading or writes it to a log.
import { isClearReading } from "@questing/shared/distance";
import {
  Accuracy,
  enableNetworkProviderAsync,
  getCurrentPositionAsync,
  getForegroundPermissionsAsync,
  hasServicesEnabledAsync,
} from "expo-location";
import { Platform } from "react-native";

import { askForLocation } from "../permissions/ask-phone";

type Reading = Parameters<typeof isClearReading>[0];

const problems = {
  /** With a button to the phone's settings. */
  off: "Turn on location to check in here.",
  /** With a button to the phone's settings. */
  rough: "Questing needs your exact spot to check you in. Turn on Precise Location.",
  /** With a Try again button, which reads again. */
  unclear: "We couldn’t get a good fix on where you are. Step outside and try again.",
} as const;

type Problem = keyof typeof problems;

type LocationAnswer =
  /** Send it right away. The server measures the distance, and an old reading proves nothing. */
  | { status: "read"; reading: Reading }
  /** `say` goes where the person tapped. */
  | { status: Problem; say: string };

/** A phone indoors can look for a long time. This keeps the button from getting stuck. */
const longestReadMs = 20_000;

const problem = (status: Problem) => ({ status, say: problems[status] });

/** Never rejects. Asks for permission first when the person hasn't answered yet. */
export async function readOnce(): Promise<LocationAnswer> {
  if (!(await askForLocation()) || !(await isTurnedOn())) return problem("off");
  try {
    if (!(await isExactAllowed())) return problem("rough");
    const found = await withinLimit(readPhone());
    // Checked against now, not the tap, because the phone's own questions can take minutes.
    if (found && isClearReading(found, new Date())) return { status: "read", reading: found };
  } catch {
    // The phone found nothing. The person can try again.
  }
  return problem("unclear");
}

/** The switch for the whole phone. Android can offer to turn it on without leaving the app. */
async function isTurnedOn(): Promise<boolean> {
  try {
    if (await hasServicesEnabledAsync()) return true;
    if (Platform.OS !== "android") return false;
    await enableNetworkProviderAsync();
    return true;
  } catch {
    return false; // They said no, or the phone could not ask.
  }
}

/** Both phones let someone share only a rough area, and still call that allowed. */
async function isExactAllowed(): Promise<boolean> {
  const { ios, android } = await getForegroundPermissionsAsync();
  return android ? android.accuracy === "fine" : ios?.accuracy !== "reduced";
}

async function readPhone(): Promise<Reading> {
  const { coords, timestamp } = await getCurrentPositionAsync({
    accuracy: Accuracy.High,
    // Already on by now. Android would also ask for its Wi-Fi scanning, which this can do without.
    mayShowUserSettingsDialog: false,
  });
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    // 0 and below mean the phone doesn't know, and `isClearReading` refuses those.
    accuracyMeters: coords.accuracy ?? 0,
    // Android may give the satellites' time, but the server compares this with the phone's clock.
    // The reading was made for this call, at most 2 seconds before it.
    readAt: new Date(Platform.OS === "android" ? Date.now() : timestamp).toISOString(),
  };
}

/** Undefined when the phone took too long. */
async function withinLimit<Found>(work: Promise<Found>): Promise<Found | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
    }, longestReadMs);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

// Shows the phone's own permission questions. Each one answers false when it cannot ask.
import { requestForegroundPermissionsAsync } from "expo-location";
import {
  AndroidImportance,
  requestPermissionsAsync,
  setNotificationChannelAsync,
} from "expo-notifications";
import { Platform } from "react-native";

/** Location is only ever asked for while the app is in use. */
export async function askForLocation(): Promise<boolean> {
  try {
    return (await requestForegroundPermissionsAsync()).granted;
  } catch {
    return false; // The phone could not ask, so nothing was allowed.
  }
}

export async function askForNotifications(): Promise<boolean> {
  try {
    if (Platform.OS === "android") {
      // Android 13 and newer only asks once the app has a channel to notify on.
      await setNotificationChannelAsync("default", {
        name: "Quest updates",
        importance: AndroidImportance.DEFAULT,
      });
    }
    return (await requestPermissionsAsync()).granted;
  } catch {
    return false; // The phone could not ask, so nothing was allowed.
  }
}

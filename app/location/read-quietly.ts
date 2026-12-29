// Where the phone is, for showing how far away something is. It never asks for anything. Nothing here
// saves the reading, sends it or writes it to a log.
import {
  Accuracy,
  getCurrentPositionAsync,
  getForegroundPermissionsAsync,
  getLastKnownPositionAsync,
  hasServicesEnabledAsync,
} from "expo-location";

interface Position {
  latitude: number;
  longitude: number;
}

/** Someone may share only a rough area, which can be too rough to say how far in miles. */
const roughestMeters = 2000;
const oldestMs = 10 * 60_000;

/** Null unless the person already lets Questing use their location, and it is turned on. Never rejects. */
export async function readQuietly(): Promise<Position | null> {
  try {
    if (!(await getForegroundPermissionsAsync()).granted) return null;
    if (!(await hasServicesEnabledAsync())) return null;
    const recent = await getLastKnownPositionAsync({
      maxAge: oldestMs,
      requiredAccuracy: roughestMeters,
    });
    const { coords } =
      recent ??
      (await getCurrentPositionAsync({
        accuracy: Accuracy.Balanced,
        // Android would ask to turn on its Wi-Fi scanning.
        mayShowUserSettingsDialog: false,
      }));
    if (coords.accuracy === null || coords.accuracy > roughestMeters) return null;
    return { latitude: coords.latitude, longitude: coords.longitude };
  } catch {
    return null; // The phone found nothing.
  }
}

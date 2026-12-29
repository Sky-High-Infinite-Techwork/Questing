// Takes a photo or lets the person choose one, with the phone's own screens. The app never looks
// through anyone's photos: it gets the one that was chosen, and keeps only a clean copy of it.
import { File } from "expo-file-system";
import {
  getPendingResultAsync,
  type ImagePickerOptions,
  type ImagePickerResult,
  launchCameraAsync,
  launchImageLibraryAsync,
  requestCameraPermissionsAsync,
} from "expo-image-picker";

import { words } from "../ui/words";
import { cleanPhoto } from "./clean-photo";
import { addPhoto, type FileStore } from "./phone-files";

type PickedPhoto =
  /** For `useFile`, and for what is sent. */
  | { status: "added"; id: string }
  | { status: "cancelled" }
  /** `say` goes where the person tapped. The camera one needs a button to the phone's settings. */
  | { status: "failed" | "cameraOff"; say: string };

/** The phone hands over the photo as it is, because saving it again is done once, by `cleanPhoto`. */
const options: ImagePickerOptions = { mediaTypes: "images", quality: 1 };

const failed = (say: string) => ({ status: "failed", say }) as const;

/** Never rejects. */
export async function takePhoto(store: FileStore): Promise<PickedPhoto> {
  try {
    if (!(await requestCameraPermissionsAsync()).granted) {
      return { status: "cameraOff", say: words.cameraOff };
    }
    return await keep(store, await launchCameraAsync(options));
  } catch {
    return failed(words.cameraFailed);
  }
}

/** Never rejects. Needs no permission. */
export async function choosePhoto(store: FileStore): Promise<PickedPhoto> {
  try {
    return await keep(store, await launchImageLibraryAsync(options));
  } catch {
    return failed(words.photoUnreadable);
  }
}

/**
 * Android can close the app's screen while the camera is open. A screen that takes photos asks this
 * when it opens, so the photo isn't lost. Null when there is none. Never rejects.
 */
export async function photoFromBefore(store: FileStore): Promise<PickedPhoto | null> {
  try {
    const result = await getPendingResultAsync();
    if (!result) return null;
    return "code" in result ? failed(words.cameraFailed) : await keep(store, result);
  } catch {
    return failed(words.cameraFailed);
  }
}

async function keep(store: FileStore, result: ImagePickerResult): Promise<PickedPhoto> {
  const uri = result.assets?.[0]?.uri;
  if (uri === undefined) return { status: "cancelled" };
  const content = await cleanPhoto(uri);
  // The picker's own copy still says where it was taken.
  new File(uri).delete();
  if (!content) return failed(words.photoUnreadable);
  const added = await addPhoto(store, content);
  if (added.ok) return { status: "added", id: added.id };
  return failed(added.why === "full" ? words.phoneFull : words.photoUnreadable);
}

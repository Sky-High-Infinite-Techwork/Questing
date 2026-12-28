// Saves any photo again as a plain JPEG, so where it was taken and other hidden details are gone, and
// so a photo the iPhone saved its own way, or a screenshot, is one the server takes.
import { withoutHiddenDetails } from "@questing/shared/photo";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

/** Plenty to see the details of a job, and small enough to send on a weak signal. */
const LONGEST_SIDE = 2560;
const QUALITY = 0.85;

/** Null when it isn't a photo this phone can open, or when it can't be shown to be clean. */
export async function cleanPhoto(uri: string): Promise<Uint8Array | null> {
  try {
    const photo = ImageManipulator.manipulate(uri, {
      maxWidth: LONGEST_SIDE,
      maxHeight: LONGEST_SIDE,
    });
    const image = await photo.renderAsync();
    const saved = new File(
      (await image.saveAsync({ format: SaveFormat.JPEG, compress: QUALITY })).uri,
    );
    try {
      const clean = withoutHiddenDetails(await saved.bytes());
      // Looks at what will really be sent, and not only at what was taken out.
      return clean && withoutHiddenDetails(clean)?.length === clean.length ? clean : null;
    } finally {
      saved.delete();
    }
  } catch {
    return null;
  }
}

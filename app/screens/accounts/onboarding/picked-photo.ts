// The photo the iPhone's contact picker leaves behind.
import { Directory, Paths } from "expo-file-system";

/**
 * The picker saves the person's photo in the app's cache, and nothing else ever takes it away. Never
 * throws, because the name and number still count. What is left goes after the next pick, or when the
 * app next starts.
 */
export function deletePickedPhoto() {
  try {
    const folder = new Directory(Paths.cache, "Contacts");
    if (folder.exists) folder.delete();
  } catch {
    // There is nothing for the person to do about it.
  }
}

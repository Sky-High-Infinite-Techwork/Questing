// Fingerprints, so the same words or photo are known again without keeping them.
import { createHash, createHmac } from "node:crypto";

/**
 * Always the same for the same words, whatever the spaces and capitals. Short words could be found by
 * trying them all, so the mark needs a secret key that is not in the database.
 */
export function markWords(text: string, key: string): string {
  const plain = text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return createHmac("sha256", key).update(plain).digest("base64");
}

/** Of the photo exactly as it was sent. A cropped or saved again copy has another one. */
export function markPhoto(photo: Uint8Array): string {
  return createHash("sha256").update(photo).digest("base64");
}

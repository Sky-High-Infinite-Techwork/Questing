// Takes the hidden details out of a photo: where it was taken, the phone, the time, and small copies.
// The app cleans every photo with it, and the server uses it to check that none are left.

const marker = {
  start: 0xd8,
  end: 0xd9,
  scan: 0xda,
  jfif: 0xe0,
  colorProfile: 0xe2,
  adobe: 0xee,
} as const;

/** The size and color of the picture, and the tables to read it with. */
const pictureParts = new Set([0xc0, 0xc1, 0xc2, 0xc4, 0xdb, 0xdd]);
const frames = new Set([0xc0, 0xc1, 0xc2]);

/**
 * The same picture, without anything that isn't needed to show it. The same bytes come back when
 * there was nothing to take out. Null when this isn't a whole JPEG.
 *
 * It keeps a short list of parts and drops the rest, so a kind of detail nobody thought of goes
 * too. The note on which way is up goes with them, so turn the picture itself first.
 */
export function withoutHiddenDetails(photo: Uint8Array): Uint8Array | null {
  if (photo[0] !== 0xff || photo[1] !== marker.start) return null;
  const kept: Uint8Array[] = [photo.subarray(0, 2)];
  let hasFrame = false;
  let hasScan = false;
  let at = 2;
  while (at < photo.length) {
    if (photo[at] !== 0xff) return null;
    // A part may start with extra 0xff bytes. They mean nothing, so they are dropped.
    while (photo[at + 1] === 0xff) at += 1;
    const kind = photo[at + 1];
    if (kind === undefined) return null;
    if (kind === marker.end) {
      if (!hasFrame || !hasScan) return null;
      // Some phones put a short video or a second photo after the end. It is left behind.
      kept.push(photo.subarray(at, at + 2));
      return join(kept, photo);
    }
    const length = readLength(photo, at + 2);
    let end = at + 2 + length;
    if (length < 2 || end > photo.length) return null;
    if (kind === marker.scan) {
      if (!hasFrame) return null;
      hasScan = true;
      end = endOfScan(photo, end);
    }
    if (frames.has(kind)) hasFrame = true;
    if (isNeeded(kind, photo.subarray(at + 4, end))) kept.push(photo.subarray(at, end));
    at = end;
  }
  return null;
}

function isNeeded(kind: number, content: Uint8Array): boolean {
  if (kind === marker.scan || pictureParts.has(kind)) return true;
  // Longer than this, it holds a small copy of the picture.
  if (kind === marker.jfif) return content.length === 14 && startsWith(content, "JFIF\0");
  if (kind === marker.adobe) return content.length === 12 && startsWith(content, "Adobe");
  return kind === marker.colorProfile && startsWith(content, "ICC_PROFILE\0");
}

/** Inside the picture itself, 0xff is always followed by 0 or by a restart mark. */
function endOfScan(photo: Uint8Array, start: number): number {
  let at = photo.indexOf(0xff, start);
  while (at !== -1) {
    const next = photo[at + 1];
    if (next === undefined) break;
    const isPicture = next === 0 || (next >= 0xd0 && next <= 0xd7);
    if (!isPicture) return at;
    at = photo.indexOf(0xff, at + 2);
  }
  return photo.length;
}

function readLength(photo: Uint8Array, at: number): number {
  return ((photo[at] ?? 0) << 8) | (photo[at + 1] ?? 0);
}

function startsWith(content: Uint8Array, text: string): boolean {
  return Array.from(text).every((letter, index) => content[index] === letter.charCodeAt(0));
}

function join(parts: readonly Uint8Array[], photo: Uint8Array): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  if (length === photo.length) return photo;
  const joined = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

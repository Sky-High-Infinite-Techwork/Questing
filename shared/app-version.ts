// Which phone apps still work with the server. Goes up by one only when older apps can no longer work.

/** What this app says it is. */
export const appVersion = 1;

/** The oldest app the server still works with. Raise it only once the newer app is in the stores. */
export const oldestAppVersion = 1;

/** An app that sends no version, or one we can't read, counts as the first. */
export function isTooOld(sentVersion: string | null, oldest = oldestAppVersion): boolean {
  return (/^\d{1,9}$/.test(sentVersion ?? "") ? Number(sentVersion) : 1) < oldest;
}

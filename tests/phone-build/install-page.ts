// The page people install the Android test app from: one GitHub pre-release, whose link never changes.

/** One file on the page. */
export interface PageFile {
  readonly id: number;
  readonly name: string;
  readonly digest?: string;
}

export interface Page {
  readonly files: () => Promise<readonly PageFile[]>;
  readonly upload: (file: string, name: string) => Promise<PageFile>;
  readonly rename: (file: PageFile, name: string) => Promise<void>;
  readonly remove: (file: PageFile) => Promise<void>;
  readonly setWords: (words: string) => Promise<void>;
}

export interface Build {
  readonly file: string;
  readonly commit: string;
  readonly buildNumber: number;
}

/** The file the link always points at. */
export const newestName = "questing-test.apk";
const uploadingName = "questing-test-uploading.apk";
export const previousName = "questing-test-previous.apk";
const keptBuilds = 5;

const keptName = ({ buildNumber, commit }: Build) =>
  `questing-test-build-${String(buildNumber)}-${commit.slice(0, 7)}.apk`;

function buildNumberOf({ name }: PageFile): number | undefined {
  const digits = /^questing-test-build-(\d+)-[0-9a-f]{7}\.apk$/.exec(name)?.[1];
  return digits ? Number(digits) : undefined;
}

/** Newest first. Files with any other name are left out. */
function keptOn(files: readonly PageFile[]): { file: PageFile; buildNumber: number }[] {
  return files
    .flatMap((file) => {
      const buildNumber = buildNumberOf(file);
      return buildNumber === undefined ? [] : [{ file, buildNumber }];
    })
    .sort((a, b) => b.buildNumber - a.buildNumber);
}

/** On restart or a lost reply, the live name wins. Never promote an abandoned upload. */
async function recover(page: Page): Promise<readonly PageFile[]> {
  const files = await page.files();
  const previous = files.find((file) => file.name === previousName);
  if (!previous || files.some((file) => file.name === newestName)) return files;
  // Even a lost reply may mean the restore succeeded. Check the ID before any cleanup.
  let failure: unknown;
  try {
    await page.rename(previous, newestName);
  } catch (error) {
    failure = error;
  }
  const actual = await page.files();
  if (actual.some((file) => file.id === previous.id && file.name === newestName)) return actual;
  throw new Error("Could not restore the previous download.", { cause: failure });
}

/** The workflow serializes publishers. GitHub has no atomic swap, so a crash between
 * renames can leave the name empty until the next run restores the parked file. */
export async function publish(page: Page, build: Build, words: string): Promise<void> {
  try {
    await replace(page, build, words);
  } catch (error) {
    // A failed request may have taken effect. Preserve the failure even if the link is safe.
    try {
      await recover(page);
    } catch (recoveryError) {
      throw new AggregateError(
        [error, recoveryError],
        "Could not publish the download or restore the previous download.",
      );
    }
    throw error;
  }
}

async function replace(page: Page, build: Build, words: string): Promise<void> {
  const before = await recover(page);
  const newest = keptOn(before)[0]?.buildNumber ?? 0;
  // Android refuses an older build over a newer one, so an old run started again must not publish.
  if (newest > build.buildNumber) {
    throw new Error(
      `Build ${String(newest)} is already up, and it is newer than build ${String(build.buildNumber)}.`,
    );
  }
  for (const file of before) {
    if (file.name === uploadingName || file.name === previousName) await page.remove(file);
  }
  const next = await page.upload(build.file, uploadingName);
  // A publish-only retry reuses the built APK and its build attempt from phone-build.yml.
  // Rebuilding gets a new number (run × 100 + attempt), with attempts below 100.
  // Reuse the matching numbered copy so an interrupted retry still blocks downgrades.
  // An out-of-workflow repeat with different bytes can still leave a gap in that protection.
  let archive = before.find((file) => file.name === keptName(build));
  if (!archive || !next.digest || archive.digest !== next.digest) {
    if (archive) await page.remove(archive);
    archive = await page.upload(build.file, keptName(build));
    if (archive.digest !== next.digest) throw new Error("The app changed between uploads.");
  }
  const old = before.find((file) => file.name === newestName);
  const staged = await page.files();
  if (
    staged.find((file) => file.name === newestName)?.id !== old?.id ||
    staged.find((file) => file.name === keptName(build))?.id !== archive.id ||
    !staged.some(
      (file) => file.id === next.id && file.name === uploadingName && file.digest === next.digest,
    )
  ) {
    throw new Error("Could not confirm the staged upload.");
  }
  if (old) await page.rename(old, previousName);
  await page.rename(next, newestName);
  const after = await page.files();
  if (
    !after.some(
      (file) => file.id === next.id && file.name === newestName && file.digest === next.digest,
    )
  ) {
    throw new Error("Could not confirm the new download.");
  }
  await page.setWords(words);
  const previous = after.find((file) => file.id === old?.id && file.name === previousName);
  if (previous) await page.remove(previous);
  for (const { file } of keptOn(after).slice(keptBuilds)) await page.remove(file);
}

/** The commit of the build people can install now, from the page's own words. */
export function publishedCommit(words: string): string | undefined {
  return /^Commit: ([0-9a-f]{40})$/m.exec(words)?.[1];
}

export function pageWords(build: Build, link: string): string {
  return `**Test build, not a release.** Questing Test uses made-up people and made-up data only.

## Install it on an Android phone

1. On the phone, tap **[Download Questing Test](${link})**.
2. Open the file when it's done. If the phone asks, let your browser install apps.
3. Tap **Install**.

To update, do the same again. The new one goes over the old one and keeps what you saved.

### If the phone says the developer isn't verified

Google is bringing in this check in 2027, country by country. Until it reaches yours, you won't see it. It takes a few taps and one day of waiting, only the first time.

1. In Settings, open **About phone** and tap **Build number** 7 times. This turns on Developer options.
2. In Settings, open **System**, then **Developer options**, then **Allow apps from unverified developers**. Follow the steps. The phone restarts.
3. Wait 24 hours, open the same setting again, and confirm it's you.
4. Install the app again. When the phone warns you, tap **Install anyway**.

[Google's own steps](https://support.google.com/android/answer/17588095)

## Which one this is

Build ${String(build.buildNumber)}. The bottom of the Profile tab says "App ${build.commit.slice(0, 7)}".

Commit: ${build.commit}

The last ${String(keptBuilds)} builds are kept below. The source code files are added by GitHub. You don't need them.
`;
}

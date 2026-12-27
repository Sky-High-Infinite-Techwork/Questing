// The page people install the Android test app from: one GitHub pre-release, whose link never changes.

/** One file on the page. */
export interface PageFile {
  readonly id: number;
  readonly name: string;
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

/**
 * Puts a build behind the link. The whole file is up before the old one goes, so the link is only
 * without a file for a moment. Running it again after it stopped halfway finishes the job.
 */
export async function publish(page: Page, build: Build, words: string): Promise<void> {
  const before = await page.files();
  const newest = keptOn(before)[0]?.buildNumber ?? 0;
  // Android refuses an older build over a newer one, so an old run started again must not publish.
  if (newest > build.buildNumber) {
    throw new Error(
      `Build ${String(newest)} is already up, and it is newer than build ${String(build.buildNumber)}.`,
    );
  }
  for (const file of before) {
    if (file.name === uploadingName || file.name === keptName(build)) await page.remove(file);
  }
  await page.upload(build.file, keptName(build));
  const next = await page.upload(build.file, uploadingName);
  const old = before.find((file) => file.name === newestName);
  if (old) await page.remove(old);
  await page.rename(next, newestName);
  await page.setWords(words);
  for (const { file } of keptOn(await page.files()).slice(keptBuilds)) await page.remove(file);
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

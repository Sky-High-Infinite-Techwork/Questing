// Reads a finished Android app file back with Google's own tools, and says what is wrong with it.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { type ConfigInApp, configProblems, differences, type Expected } from "./settings.ts";

/**
 * Everything the test app may ask the phone for. A new package can add one without anyone noticing,
 * so a section that needs another permission adds it here in the same pull request.
 */
const allowedPermissions = [
  "android.permission.INTERNET",
  "android.permission.VIBRATE",
  // Asked for when a person takes a photo for a quest.
  "android.permission.CAMERA",
  // Onboarding asks for these two, and says why first.
  "android.permission.ACCESS_COARSE_LOCATION",
  "android.permission.ACCESS_FINE_LOCATION",
  "android.permission.POST_NOTIFICATIONS",
  // What expo-notifications needs to show one. A person is never asked about these.
  "android.permission.ACCESS_NETWORK_STATE",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.WAKE_LOCK",
  "com.google.android.c2dm.permission.RECEIVE",
];

/** The fingerprint of the debug certificate in every Expo project. It is public, so it proves nothing about who built the app. */
const publicSignerPrint = "fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c";

export interface AndroidFile {
  /** From `aapt2 dump badging`. */
  readonly summary: string;
  /** From `aapt2 dump xmltree`. */
  readonly manifest: string;
  /** From `apksigner verify --print-certs`. */
  readonly signers: string;
  readonly config: ConfigInApp;
}

export function readAndroidFile(file: string): AndroidFile {
  const sdk = process.env.ANDROID_HOME;
  if (!sdk) throw new Error("ANDROID_HOME is not set, so the Android tools can't be found.");
  const versions = readdirSync(join(sdk, "build-tools")).filter((name) => /^[\d.]+$/.test(name));
  const newest = versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1) ?? "";
  const run = (program: string, ...words: string[]) =>
    execFileSync(program, words, { encoding: "utf8", maxBuffer: 100_000_000 });
  const tool = (name: string) => join(sdk, "build-tools", newest, name);
  return {
    summary: run(tool("aapt2"), "dump", "badging", file),
    manifest: run(tool("aapt2"), "dump", "xmltree", "--file", "AndroidManifest.xml", file),
    signers: run(tool("apksigner"), "verify", "--print-certs", file),
    config: JSON.parse(run("unzip", "-p", file, "assets/app.config")) as ConfigInApp,
  };
}

export function androidProblems(file: AndroidFile, expected: Expected): string[] {
  const inSummary = (pattern: RegExp) => pattern.exec(file.summary)?.[1];
  const inManifest = (name: string) =>
    new RegExp(`android:${name}\\(0x[0-9a-f]+\\)=(\\S+)`).exec(file.manifest)?.[1];
  const permissions = [...file.summary.matchAll(/^uses-permission[^:]*: name='([^']+)'/gm)].map(
    ([, name = ""]) => name,
  );
  // Android's own support library makes this one, so other apps can't send the app messages.
  const ownPermission = `${expected.id}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`;
  const signers = [...file.signers.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/g)];

  const problems = [
    ...configProblems(file.config, expected),
    ...differences({
      "The app id": [inSummary(/^package: name='([^']+)'/m), expected.id],
      "The build number": [inSummary(/ versionCode='(\d+)'/), String(expected.buildNumber)],
      "The name": [inSummary(/^application-label:'([^']+)'/m), "Questing Test"],
      // Backups would copy a person's saved data off the phone.
      "Letting Android back up the app's data": [inManifest("allowBackup"), "false"],
      // Android refuses plain http by itself when neither of these is there.
      "Plain http": [inManifest("usesCleartextTraffic") ?? "false", "false"],
      "The file of network exceptions": [inManifest("networkSecurityConfig"), undefined],
      "Being open to a debugger": [/^application-debuggable/m.test(file.summary), false],
    }),
    ...permissions
      .filter((name) => name !== ownPermission && !allowedPermissions.includes(name))
      .map((name) => `The app asks for ${name}. If it should, add it to allowedPermissions`),
  ];
  if (signers.length === 0 || signers.some(([, key]) => key !== publicSignerPrint)) {
    problems.push("The app isn't signed with the test key, so it can't go over the last build");
  }
  for (const chip of ["arm64-v8a", "x86_64"]) {
    if (!new RegExp(`^native-code:.*'${chip}'`, "m").test(file.summary)) {
      problems.push(`The app has no code for ${chip} phones`);
    }
  }
  return problems;
}

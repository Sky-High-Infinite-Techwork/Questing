import assert from "node:assert/strict";
import { test } from "node:test";

import { type AndroidFile, androidProblems } from "./android-file.ts";
import { showsWords } from "./android-screen.ts";
import { type IPhoneFile, iPhoneProblems } from "./iphone-file.ts";
import { readSettings } from "./settings.ts";

const id = "com.skyhighinfinitetechwork.questing.test";
const commit = "a1b2c3d".padEnd(40, "0");
const env = {
  QUESTING_APP: "test",
  QUESTING_COMMIT: commit,
  QUESTING_SERVER_URL: "",
  GITHUB_RUN_NUMBER: "12",
  GITHUB_RUN_ATTEMPT: "3",
};
const expected = readSettings(env);

await test("a full set of settings says what the finished app must hold", () => {
  assert.deepEqual(expected, { id, commit, buildNumber: 1203, serverUrl: undefined });
  const withSite = readSettings({ ...env, QUESTING_SERVER_URL: "https://example.com" });
  assert.equal(withSite.serverUrl, "https://example.com");
});

const badSettings: [name: string, value: string | undefined][] = [
  ["QUESTING_APP", undefined],
  ["QUESTING_APP", ""],
  ["QUESTING_APP", "live"],
  ["QUESTING_COMMIT", undefined],
  ["QUESTING_COMMIT", ""],
  ["QUESTING_COMMIT", "a1b2c3d"],
  ["QUESTING_SERVER_URL", "http://example.com"],
  ["QUESTING_SERVER_URL", "http://localhost:4310"],
  ["GITHUB_RUN_NUMBER", undefined],
  ["GITHUB_RUN_ATTEMPT", undefined],
];
for (const [name, value] of badSettings) {
  await test(`a build with ${name} ${value ? `set to ${value}` : `missing (${String(value)})`} is refused`, () => {
    assert.throws(() => readSettings({ ...env, [name]: value }), /QUESTING_|run number/);
  });
}

const good: AndroidFile = {
  summary: `package: name='${id}' versionCode='1203' versionName='0.1.0' compileSdkVersion='36'
uses-permission: name='android.permission.INTERNET'
uses-permission: name='android.permission.VIBRATE'
uses-permission: name='android.permission.CAMERA'
uses-permission: name='android.permission.ACCESS_FINE_LOCATION'
uses-permission: name='${id}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'
application-label:'Questing Test'
native-code: 'arm64-v8a' 'x86_64'`,
  manifest: "A: http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=false",
  signers:
    "Signer #1 certificate SHA-256 digest: fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c",
  config: { extra: { site: "test", commit } },
};

await test("a right Android app passes", () => {
  assert.deepEqual(androidProblems(good, expected), []);
});

const swap = (part: "summary" | "manifest" | "signers", from: string, to: string): AndroidFile => {
  assert.ok(good[part].includes(from));
  return { ...good, [part]: good[part].replaceAll(from, to) };
};
const add = (part: "summary" | "manifest" | "signers", line: string): AndroidFile => ({
  ...good,
  [part]: `${good[part]}\n${line}`,
});
const wrongApps: [what: string, file: AndroidFile, message: RegExp][] = [
  ["another id", swap("summary", `name='${id}' v`, "name='com.other' v"), /app id is com\.other/],
  ["another build number", swap("summary", "1203", "1202"), /build number is 1202/],
  ["another name", swap("summary", "Questing Test", "Questing"), /name is Questing,/],
  [
    "another commit",
    { ...good, config: { extra: { site: "test", commit: "local" } } },
    /commit is local/,
  ],
  ["the live site", { ...good, config: { extra: { site: "live", commit } } }, /site is live/],
  ["no config", { ...good, config: {} }, /site is undefined/],
  [
    "a server nobody asked for",
    { ...good, config: { extra: { site: "test", commit, serverUrl: "https://example.com" } } },
    /server address is https/,
  ],
  ["backups on", swap("manifest", "=false", "=true"), /back up .* is true/],
  ["nothing said about backups", { ...good, manifest: "" }, /back up .* is undefined/],
  [
    "plain http on",
    add(
      "manifest",
      "A: http://schemas.android.com/apk/res/android:usesCleartextTraffic(0x010104ec)=true",
    ),
    /Plain http is true/,
  ],
  [
    "network exceptions",
    add(
      "manifest",
      "A: http://schemas.android.com/apk/res/android:networkSecurityConfig(0x01010527)=@0x7f1",
    ),
    /network exceptions/,
  ],
  ["a debugger allowed", add("summary", "application-debuggable"), /debugger is true/],
  [
    "a new permission",
    add("summary", "uses-permission-sdk-23: name='android.permission.RECORD_AUDIO'"),
    /asks for android\.permission\.RECORD_AUDIO/,
  ],
  [
    "a permission from Expo's own project",
    add(
      "summary",
      "uses-permission: name='android.permission.READ_EXTERNAL_STORAGE' maxSdkVersion='32'",
    ),
    /asks for android\.permission\.READ_EXTERNAL_STORAGE/,
  ],
  ["another signer", swap("signers", "fac6", "0000"), /test key/],
  [
    "a second signer",
    add("signers", `Signer #2 certificate SHA-256 digest: ${"b".repeat(64)}`),
    /test key/,
  ],
  ["no signer", { ...good, signers: "" }, /test key/],
  ["no code for real phones", swap("summary", "'arm64-v8a' ", ""), /no code for arm64-v8a/],
];
for (const [what, file, message] of wrongApps) {
  await test(`an Android app with ${what} fails, and only for that`, () => {
    const problems = androidProblems(file, expected);
    assert.match(problems.join("\n"), message);
    assert.ok(problems.length === 1 || what === "no config", problems.join("\n"));
  });
}

const goodIPhone: IPhoneFile = {
  info: {
    CFBundleIdentifier: id,
    CFBundleVersion: "1203",
    CFBundleDisplayName: "Questing Test",
    CFBundleIcons: { CFBundlePrimaryIcon: { CFBundleIconName: "AppIcon" } },
    DTPlatformName: "iphoneos",
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true },
    NSLocationWhenInUseUsageDescription: "To show quests nearby",
    NSCameraUsageDescription: "To take a photo",
    NSPhotoLibraryUsageDescription: "To pick a photo",
    NSContactsUsageDescription: "To pick a person",
  },
  config: { extra: { site: "test", commit } },
  chips: "arm64",
  pictures: ["AppIcon"],
  signedFor: { "aps-environment": "development" },
  askedFor: { "aps-environment": "development" },
};

await test("a right iPhone app passes", () => {
  assert.deepEqual(iPhoneProblems(goodIPhone, expected), []);
});

const withInfo = (info: Record<string, unknown>): IPhoneFile => ({
  ...goodIPhone,
  info: { ...goodIPhone.info, ...info },
});
const wrongIPhones: [what: string, file: IPhoneFile, message: RegExp][] = [
  ["another id", withInfo({ CFBundleIdentifier: "com.other" }), /app id is com\.other/],
  ["another build number", withInfo({ CFBundleVersion: "1" }), /build number is 1,/],
  ["another name", withInfo({ CFBundleDisplayName: "Questing" }), /name is Questing,/],
  ["code for a simulator", withInfo({ DTPlatformName: "iphonesimulator" }), /iphonesimulator/],
  ["another chip", { ...goodIPhone, chips: "x86_64" }, /chip is x86_64/],
  [
    "another commit",
    { ...goodIPhone, config: { extra: { site: "test", commit: "local" } } },
    /commit is local/,
  ],
  [
    "plain http on",
    withInfo({ NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } }),
    /Plain http is true/,
  ],
  [
    "network exceptions",
    withInfo({ NSAppTransportSecurity: { NSExceptionDomains: {} } }),
    /network exceptions/,
  ],
  [
    "a new question",
    withInfo({ NSMicrophoneUsageDescription: "To record a sound" }),
    /ask for NSMicrophoneUsageDescription/,
  ],
  ["no icon name", withInfo({ CFBundleIcons: undefined }), /no icon/],
  ["no icon picture", { ...goodIPhone, pictures: ["Logo"] }, /no icon/],
  ["a lost permission", { ...goodIPhone, signedFor: {} }, /lost aps-environment/],
  [
    "a changed permission",
    { ...goodIPhone, signedFor: { "aps-environment": "production" } },
    /lost aps-environment/,
  ],
];
for (const [what, file, message] of wrongIPhones) {
  await test(`an iPhone app with ${what} fails, and only for that`, () => {
    const problems = iPhoneProblems(file, expected);
    assert.match(problems.join("\n"), message);
    assert.equal(problems.length, 1);
  });
}

await test("an older Android app counts as open once it shows words of its own", () => {
  const node = (text: string, app: string) =>
    `<node index="0" text="${text}" resource-id="" class="android.widget.TextView" package="${app}" />`;
  const clock = node("3:42", "com.android.systemui");
  assert.equal(showsWords(clock + node("Good morning", id), id), true);
  assert.equal(showsWords(clock + node("", id), id), false);
  assert.equal(showsWords(node("Good morning", `${id}.other`), id), false);
  assert.equal(showsWords("ERROR: could not get idle state.", id), false);
});

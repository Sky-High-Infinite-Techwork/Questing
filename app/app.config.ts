// The one app config: ids, name, icon, version, and what the build is told through `extra`.
import type { ExpoConfig } from "expo/config";
import { withAndroidManifest, withMainApplication } from "expo/config-plugins";

import { themeColors } from "./theme/colors.ts";

type Env = Record<string, string | undefined>;

/** The phone or the simulator's own machine. Only these may use plain http. */
const ownMachine = ["localhost", "127.0.0.1", "10.0.2.2"];

const apps = {
  test: { name: "Questing Test", id: "com.skyhighinfinitetechwork.questing.test", art: "-test" },
  live: { name: "Questing", id: "com.skyhighinfinitetechwork.questing", art: "" },
};

// GitHub hands over an unset setting as an empty string, so empty counts as missing here.
function readSite(value: string | undefined): keyof typeof apps {
  if (!value) return "test";
  if (value === "test" || value === "live") return value;
  throw new Error(`QUESTING_APP must be "test" or "live", not "${value}".`);
}

function readCommit(value: string | undefined): string {
  if (!value) return "local";
  if (/^[0-9a-f]{40}$/.test(value)) return value;
  throw new Error(`QUESTING_COMMIT must be a full commit id, not "${value}".`);
}

function readServerUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (url?.origin !== value) {
    throw new Error(
      "QUESTING_SERVER_URL must be only an address, like https://example.com, with no slash at the end.",
    );
  }
  if (url.protocol === "https:") return value;
  if (url.protocol === "http:" && ownMachine.includes(url.hostname)) return value;
  throw new Error("QUESTING_SERVER_URL must start with https, unless it is this machine.");
}

/** Where the Update button goes. Missing until there is a store or a test page to send people to. */
function readUpdateUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (URL.canParse(value) && new URL(value).protocol === "https:") return value;
  throw new Error("QUESTING_UPDATE_URL must be an address that starts with https.");
}

/** Goes up with every run and every rerun on GitHub, because no store takes a number twice. */
function readBuildNumber(env: Env): number {
  if (!env.GITHUB_RUN_NUMBER) return 1;
  const run = Number(env.GITHUB_RUN_NUMBER);
  const attempt = Number(env.GITHUB_RUN_ATTEMPT);
  // From attempt 100 on, a rerun would take the next run's numbers.
  if (Number.isInteger(run) && Number.isInteger(attempt) && attempt < 100) {
    return run * 100 + attempt;
  }
  throw new Error("The run number and attempt from GitHub do not make a build number.");
}

/** expo-notifications asks for these to put a number on the app's icon, which the app never does. */
const badgePermissions = [
  "android.permission.READ_APP_BADGE",
  "com.anddoes.launcher.permission.UPDATE_COUNT",
  "com.htc.launcher.permission.READ_SETTINGS",
  "com.htc.launcher.permission.UPDATE_SHORTCUT",
  "com.huawei.android.launcher.permission.CHANGE_BADGE",
  "com.huawei.android.launcher.permission.READ_SETTINGS",
  "com.huawei.android.launcher.permission.WRITE_SETTINGS",
  "com.majeur.launcher.permission.UPDATE_BADGE",
  "com.oppo.launcher.permission.READ_SETTINGS",
  "com.oppo.launcher.permission.WRITE_SETTINGS",
  "com.sec.android.provider.badge.permission.READ",
  "com.sec.android.provider.badge.permission.WRITE",
  "com.sonyericsson.home.permission.BROADCAST_BADGE",
  "com.sonymobile.home.permission.PROVIDER_INSERT_BADGE",
  "me.everything.badger.permission.BADGE_COUNT_READ",
  "me.everything.badger.permission.BADGE_COUNT_WRITE",
];

/** Android refuses plain http in a release build. The iPhone already allows its own machine. */
function allowPlainHttp(config: ExpoConfig): ExpoConfig {
  return withAndroidManifest(config, (android) => {
    for (const application of android.modResults.manifest.application ?? []) {
      application.$["android:usesCleartextTraffic"] = "true";
    }
    return android;
  });
}

const packageList = "PackageList(this).packages.apply {";

/** Puts modules/keep-typing ahead of React Native's own box on Android, which takes the first one it finds. */
export function putOurBoxFirst(mainApplication: string): string {
  if (mainApplication.split(packageList).length !== 2) {
    throw new Error(
      `Expo's MainApplication no longer has one "${packageList}", so boxes lose letters.`,
    );
  }
  const ours = "com.skyhighinfinitetechwork.questing.keeptyping.KeepTypingPackage()";
  return mainApplication.replace(packageList, `${packageList}\n          add(0, ${ours})`);
}

function keepTyping(config: ExpoConfig): ExpoConfig {
  return withMainApplication(config, (android) => {
    android.modResults.contents = putOurBoxFirst(android.modResults.contents);
    return android;
  });
}

export function appConfig(env: Env): ExpoConfig {
  const site = readSite(env.QUESTING_APP);
  const serverUrl = readServerUrl(env.QUESTING_SERVER_URL);
  const buildNumber = readBuildNumber(env);
  const { name, id, art } = apps[site];
  const { light, dark } = themeColors;

  const config: ExpoConfig = {
    name,
    slug: "questing",
    version: "0.1.0",
    orientation: "portrait",
    userInterfaceStyle: "automatic",
    platforms: ["ios", "android"],
    ios: {
      bundleIdentifier: id,
      buildNumber: String(buildNumber),
      icon: { light: `./assets/icon${art}.png`, dark: `./assets/icon${art}-dark.png` },
    },
    android: {
      package: id,
      versionCode: buildNumber,
      // Expo's default would copy everything a person saved in the app to their Google account.
      allowBackup: false,
      // Expo's own project asks for these three. The app doesn't use them.
      blockedPermissions: [
        "android.permission.SYSTEM_ALERT_WINDOW",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
        // Expo adds these automatically. Contact selection never reads or writes the address book.
        "android.permission.READ_CONTACTS",
        "android.permission.WRITE_CONTACTS",
        // The sign-in is kept without asking for a face or a finger.
        "android.permission.USE_BIOMETRIC",
        "android.permission.USE_FINGERPRINT",
        // expo-network brings this one to read the phone's address. The app only asks if there is signal.
        "android.permission.ACCESS_WIFI_STATE",
        // expo-background-task's library brings this one for long jobs. The app's are short.
        "android.permission.FOREGROUND_SERVICE",
        // expo-notifications brings this one. It tells an app which link or ad it was installed from.
        "com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE",
        ...badgePermissions,
      ],
      adaptiveIcon: {
        foregroundImage: `./assets/android-icon${art}.png`,
        backgroundColor: light.accent,
      },
    },
    plugins: [
      [
        "expo-splash-screen",
        {
          image: `./assets/launch${art}.png`,
          imageWidth: 120,
          backgroundColor: light.background,
          dark: {
            image: `./assets/launch${art}-dark.png`,
            backgroundColor: dark.background,
          },
        },
      ],
      // The iPhone's own picker hands over one person and never asks this. Apple refuses an app that holds
      // contact code without the words (ITMS-90683).
      ["expo-contacts", { contactsPermission: "Questing gets only the person you pick." }],
      ["expo-secure-store", { faceIDPermission: false }],
      // Everything the app saves is encrypted. Without this the app refuses to save at all.
      ["expo-sqlite", { useSQLCipher: true }],
      // Lets the iPhone wake the closed app now and then, to send what waits.
      "expo-background-task",
      [
        "expo-image-picker",
        {
          cameraPermission: "Questing uses the camera when you take a photo for a quest.",
          // The phone's own picker needs no permission. Apple still wants the words in the app.
          photosPermission: "Questing gets only the photos you choose.",
          microphonePermission: false,
        },
      ],
      [
        "expo-location",
        {
          locationWhenInUsePermission:
            "Questing uses your location to show quests near you and to check you in on site. Only while you use the app.",
          locationAlwaysAndWhenInUsePermission: false,
          locationAlwaysPermission: false,
          motionUsagePermission: false,
          locationFullAccuracyPermission: false,
        },
      ],
      // Adds the map library's native parts to the iPhone project.
      "@maplibre/maplibre-react-native",
      ["expo-notifications", { enableRemoteNotifications: false }],
    ],
    extra: {
      site,
      commit: readCommit(env.QUESTING_COMMIT),
      serverUrl,
      updateUrl: readUpdateUrl(env.QUESTING_UPDATE_URL),
    },
  };
  return serverUrl?.startsWith("http:") ? allowPlainHttp(config) : config;
}

export default keepTyping(appConfig(process.env));

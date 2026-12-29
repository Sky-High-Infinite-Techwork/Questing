// Reads a finished iPhone app back out of its Xcode archive with Apple's own tools, and says what is
// wrong with it.
import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { type ConfigInApp, configProblems, differences, type Expected } from "./settings.ts";

/**
 * Every question the iPhone app may put to a person, like asking for their location. A section that
 * needs one adds it here in the same pull request.
 */
const allowedQuestions = [
  "NSLocationWhenInUseUsageDescription",
  "NSCameraUsageDescription",
  // The phone's own picker never asks this. Apple wants the words in the app anyway.
  "NSPhotoLibraryUsageDescription",
  // The same goes for the phone's own contact picker.
  "NSContactsUsageDescription",
];

type Values = Readonly<Record<string, unknown>>;

export interface IPhoneFile {
  /** The app's Info.plist. */
  readonly info: Values;
  readonly config: ConfigInApp;
  /** What kind of phone chip the app's code is for, from `lipo`. */
  readonly chips: string;
  /** The names of the pictures inside the app, from `assetutil`. */
  readonly pictures: readonly string[];
  /** What the signature says the app may use, like push alerts. */
  readonly signedFor: Values;
  /** What the project asked to be signed for. */
  readonly askedFor: Values;
}

function run(program: string, words: string[], input?: string | Buffer): string {
  return execFileSync(program, words, { encoding: "utf8", input, maxBuffer: 100_000_000 });
}

/** Reads Apple's own settings format. Nothing at all means no settings. */
function readPlist(text: string | Buffer): Values {
  if (text.length === 0) return {};
  return JSON.parse(run("plutil", ["-convert", "json", "-o", "-", "-"], text)) as Values;
}

export function readIPhoneFile(archive: string, project: string): IPhoneFile {
  const [app, ...others] = globSync("Products/Applications/*.app", { cwd: archive });
  if (!app || others.length > 0) throw new Error("The archive must hold exactly one app.");
  const inApp = (file: string) => join(archive, app, file);
  const asked = globSync("*/*.entitlements", { cwd: project });
  if (asked.length !== 1) throw new Error("The project must hold exactly one .entitlements file.");
  const info = readPlist(readFileSync(inApp("Info.plist")));
  const catalog = JSON.parse(run("assetutil", ["--info", inApp("Assets.car")])) as Values[];

  run("codesign", ["--verify", "--strict", inApp("")]);
  return {
    info,
    config: JSON.parse(readFileSync(inApp("EXConstants.bundle/app.config"), "utf8")) as ConfigInApp,
    chips: run("lipo", ["-archs", inApp(String(info.CFBundleExecutable))]).trim(),
    pictures: catalog.flatMap(({ Name }) => (typeof Name === "string" ? [Name] : [])),
    signedFor: readPlist(run("codesign", ["-d", "--entitlements", "-", "--xml", inApp("")])),
    askedFor: readPlist(readFileSync(join(project, asked[0] ?? ""))),
  };
}

export function iPhoneProblems(file: IPhoneFile, expected: Expected): string[] {
  const { info, pictures, signedFor, askedFor } = file;
  const icons = info.CFBundleIcons as { CFBundlePrimaryIcon?: Values } | undefined;
  const icon = icons?.CFBundlePrimaryIcon?.CFBundleIconName;
  const network = info.NSAppTransportSecurity as Values | undefined;

  const problems = [
    ...configProblems(file.config, expected),
    ...differences({
      "The app id": [info.CFBundleIdentifier, expected.id],
      "The build number": [info.CFBundleVersion, String(expected.buildNumber)],
      "The name": [info.CFBundleDisplayName, "Questing Test"],
      "What it was built for": [info.DTPlatformName, "iphoneos"],
      "The chip": [file.chips, "arm64"],
      "Plain http": [network?.NSAllowsArbitraryLoads ?? false, false],
      "The list of network exceptions": [network?.NSExceptionDomains, undefined],
    }),
    ...Object.keys(info)
      .filter((name) => name.endsWith("UsageDescription") && !allowedQuestions.includes(name))
      .map((name) => `The app can ask for ${name}. If it should, add it to allowedQuestions`),
    ...Object.keys(askedFor)
      .filter((name) => JSON.stringify(signedFor[name]) !== JSON.stringify(askedFor[name]))
      .map((name) => `The signature lost ${name}`),
  ];
  if (typeof icon !== "string" || !pictures.includes(icon)) problems.push("The app has no icon");
  return problems;
}

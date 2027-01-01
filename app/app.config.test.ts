import { appConfig } from "./app.config";

const commit = "0123456789abcdef0123456789abcdef01234567";

test("a local run is the test app, with no commit and no server", () => {
  const config = appConfig({});
  expect(config.name).toBe("Questing Test");
  expect(config.extra).toEqual({
    site: "test",
    commit: "local",
    serverUrl: undefined,
    updateUrl: undefined,
  });
  expect(config.ios?.buildNumber).toBe("1");
  expect(config.android?.versionCode).toBe(1);
});

test("an empty setting counts as missing", () => {
  const empty = { QUESTING_APP: "", QUESTING_COMMIT: "", QUESTING_SERVER_URL: "" };
  expect(appConfig(empty)).toEqual(appConfig({}));
});

test("the test app and the real app can sit on one phone", () => {
  const testApp = appConfig({ QUESTING_APP: "test" });
  const liveApp = appConfig({ QUESTING_APP: "live" });
  expect(testApp.ios?.bundleIdentifier).toBe("com.skyhighinfinitetechwork.questing.test");
  expect(testApp.android?.package).toBe("com.skyhighinfinitetechwork.questing.test");
  expect(liveApp.ios?.bundleIdentifier).toBe("com.skyhighinfinitetechwork.questing");
  expect(liveApp.android?.package).toBe("com.skyhighinfinitetechwork.questing");
  expect(liveApp.name).toBe("Questing");
});

test("every picture exists, and only the test app uses the ones with the TEST band", () => {
  const pictures = (site: string) =>
    JSON.stringify(appConfig({ QUESTING_APP: site })).match(/\.\/assets\/[^"]+/g) ?? [];
  const testApp = pictures("test");
  const liveApp = pictures("live");
  expect(testApp).toHaveLength(5);
  expect(testApp.every((file) => file.includes("-test"))).toBe(true);
  expect(liveApp).toHaveLength(5);
  expect(liveApp.some((file) => file.includes("-test"))).toBe(false);
  for (const file of [...testApp, ...liveApp]) {
    expect(() => jest.requireActual<object>(file)).not.toThrow();
  }
});

test("Android copies nothing a person saved off the phone", () => {
  expect(appConfig({}).android?.allowBackup).toBe(false);
});

test("a site that is not test or live is refused", () => {
  expect(() => appConfig({ QUESTING_APP: "Live" })).toThrow("QUESTING_APP");
});

test("the full commit id is kept, and anything else is refused", () => {
  expect(appConfig({ QUESTING_COMMIT: commit }).extra?.commit).toBe(commit);
  expect(() => appConfig({ QUESTING_COMMIT: commit.slice(0, 7) })).toThrow("QUESTING_COMMIT");
});

test("a run on GitHub sets the same build number on both phones", () => {
  const config = appConfig({ GITHUB_RUN_NUMBER: "42", GITHUB_RUN_ATTEMPT: "3" });
  expect(config.ios?.buildNumber).toBe("4203");
  expect(config.android?.versionCode).toBe(4203);
});

test.each([undefined, "x", "100"])("a run attempt of %s is refused", (attempt) => {
  const env = { GITHUB_RUN_NUMBER: "42", GITHUB_RUN_ATTEMPT: attempt };
  expect(() => appConfig(env)).toThrow("build number");
});

test.each([
  "https://test.example.com",
  "http://localhost:4310",
  "http://127.0.0.1:4310",
  "http://10.0.2.2:4310",
])("the app may use the server at %s", (address) => {
  expect(appConfig({ QUESTING_SERVER_URL: address }).extra?.serverUrl).toBe(address);
});

test.each([
  "http://test.example.com",
  "http://localhost.example.com",
  "http://192.168.1.5:3000",
  "https://test.example.com/",
  "https://test.example.com/api",
  "https://user:word@test.example.com",
  "ftp://localhost",
  "test.example.com",
])("the app may not use the server at %s", (address) => {
  expect(() => appConfig({ QUESTING_SERVER_URL: address })).toThrow("QUESTING_SERVER_URL");
});

test("only a build that talks to its own machine opens Android to plain http", () => {
  const talkingTo = (address: string) => appConfig({ QUESTING_SERVER_URL: address });
  const manifestChange = "mods.android.manifest";
  expect(talkingTo("http://localhost:4310")).toHaveProperty(manifestChange);
  expect(talkingTo("https://localhost:4310")).not.toHaveProperty(manifestChange);
  expect(talkingTo("https://test.example.com")).not.toHaveProperty(manifestChange);
});

test("the phone's database is built with encryption", () => {
  expect(appConfig({}).plugins).toContainEqual(["expo-sqlite", { useSQLCipher: true }]);
});

test("the iPhone may wake the closed app, which it refuses without this", () => {
  expect(appConfig({}).plugins).toContain("expo-background-task");
});

test("the app never asks for the microphone, and says why it asks for the camera", () => {
  const plugin = appConfig({}).plugins?.find((entry) => entry[0] === "expo-image-picker");
  expect(plugin?.[1]).toMatchObject({
    microphonePermission: false,
    cameraPermission: expect.stringContaining("take a photo") as string,
  });
});

test("the app never reads the phone's contacts, and the iPhone app has the words Apple wants anyway", () => {
  const { android, plugins } = appConfig({});
  expect(android?.blockedPermissions).toEqual(
    expect.arrayContaining([
      "android.permission.READ_CONTACTS",
      "android.permission.WRITE_CONTACTS",
    ]),
  );
  expect(plugins).toContainEqual([
    "expo-contacts",
    { contactsPermission: "Questing gets only the person you pick." },
  ]);
});

test("the Update button's address must be https", () => {
  const address = "https://example.com/app";
  expect(appConfig({ QUESTING_UPDATE_URL: address }).extra?.updateUrl).toBe(address);
  for (const wrong of ["http://example.com", "example.com", "javascript:alert(1)"]) {
    expect(() => appConfig({ QUESTING_UPDATE_URL: wrong })).toThrow("QUESTING_UPDATE_URL");
  }
});

test("the phone's keys are left out of Android's backups, and so is everything saved in files", () => {
  const { readFileSync } = jest.requireActual<{
    readFileSync: (path: string, kind: "utf8") => string;
  }>("node:fs");
  // The tests run from app/, and packages sit beside it.
  const folder = "../node_modules/expo-secure-store/android/src/main/res/xml/";
  for (const name of ["secure_store_backup_rules", "secure_store_data_extraction_rules"]) {
    const rules = readFileSync(`${folder}${name}.xml`, "utf8");
    // Android backs up only what is included, once anything is. Files are not, so they stay here.
    expect(new Set(rules.match(/<include [^>]*>/g))).toEqual(
      new Set(['<include domain="sharedpref" path="."/>']),
    );
    expect(rules).toContain('<exclude domain="sharedpref" path="SecureStore"/>');
  }
  expect(appConfig({}).plugins).toContainEqual(["expo-secure-store", { faceIDPermission: false }]);
});

// Takes and chooses photos with a stand-in for the phone's own screens.
import { Directory, File, Paths } from "expo-file-system";
import * as picker from "expo-image-picker";

import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { words } from "../ui/words";
import { cleanPhoto } from "./clean-photo";
import { type FileStore, onDisk } from "./phone-files";
import { choosePhoto, photoFromBefore, takePhoto } from "./pick-photo";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});
jest.mock("expo-image-picker");
jest.mock("./clean-photo");

const phone = jest.mocked(picker);
const clean = jest.mocked(cleanPhoto);
const original = new File(Paths.document, "picked.heic");
const picked = {
  canceled: false as const,
  assets: [{ uri: original.uri, width: 1, height: 1 }],
};

let database: Database;
let store: FileStore;

beforeEach(async () => {
  jest.resetAllMocks();
  const folder = newFolder();
  database = await openDatabase(folder, "ab".repeat(32), steps);
  const { read, write } = database;
  store = { folder: new Directory(`file://${folder}`), read, write };
  await original.write(new Uint8Array([9]));
  clean.mockResolvedValue(new Uint8Array([1, 2]));
  allowCamera(true);
});

afterEach(() => database.close());

function allowCamera(granted: boolean) {
  phone.requestCameraPermissionsAsync.mockResolvedValue({
    granted,
    status: granted ? picker.PermissionStatus.GRANTED : picker.PermissionStatus.DENIED,
    canAskAgain: false,
    expires: "never",
  });
}

const ways = [
  ["taken", takePhoto, phone.launchCameraAsync],
  ["chosen", choosePhoto, phone.launchImageLibraryAsync],
  ["left from before", photoFromBefore, phone.getPendingResultAsync],
] as const;

test.each(ways)(
  "a photo that was %s is kept clean, and the original goes",
  async (_, pick, ask) => {
    ask.mockResolvedValue(picked);
    const photo = await pick(store);
    if (photo?.status !== "added") throw new Error("It was not added.");
    expect([...(await onDisk(store, photo.id).bytes())]).toEqual([1, 2]);
    expect(clean).toHaveBeenCalledWith(original.uri);
    expect(original.exists).toBe(false);
  },
);

test.each(ways)(
  "one that can't be cleaned when %s is refused, and it goes too",
  async (_, pick, ask) => {
    ask.mockResolvedValue(picked);
    clean.mockResolvedValue(null);
    expect(await pick(store)).toEqual({ status: "failed", say: words.photoUnreadable });
    expect(original.exists).toBe(false);
  },
);

test("closing the phone's screen is not a mistake", async () => {
  phone.launchImageLibraryAsync.mockResolvedValue({ canceled: true, assets: null });
  expect(await choosePhoto(store)).toEqual({ status: "cancelled" });
});

test("with the camera off it says so, and the camera isn't opened", async () => {
  allowCamera(false);
  expect(await takePhoto(store)).toEqual({ status: "cameraOff", say: words.cameraOff });
  expect(phone.launchCameraAsync).not.toHaveBeenCalled();
});

test("a phone screen that breaks says what to do", async () => {
  phone.launchCameraAsync.mockRejectedValue(new Error("There is no camera."));
  phone.launchImageLibraryAsync.mockRejectedValue(new Error("It isn't on this phone."));
  expect(await takePhoto(store)).toEqual({ status: "failed", say: words.cameraFailed });
  expect(await choosePhoto(store)).toEqual({ status: "failed", say: words.photoUnreadable });
});

test("most of the time there is nothing from before", async () => {
  phone.getPendingResultAsync.mockResolvedValue(null);
  expect(await photoFromBefore(store)).toBeNull();
});

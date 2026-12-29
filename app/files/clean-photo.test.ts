// Cleans a photo the way the phone does, with a stand-in for the part that saves it again.
import { withoutHiddenDetails } from "@questing/shared/photo";
import { File, Paths } from "expo-file-system";

import { photoWithLocation } from "../../tests/photo-with-location";
import { cleanPhoto } from "./clean-photo";

const mockManipulate = jest.fn<object, []>();
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: { manipulate: () => mockManipulate() },
}));

const saved = new File(Paths.document, "saved-again.jpg");
const saveAsync = jest.fn(() => Promise.resolve({ uri: saved.uri }));

async function phoneSaves(content: Uint8Array) {
  await saved.write(content);
  const renderAsync = () => Promise.resolve({ saveAsync });
  mockManipulate.mockReturnValue({ renderAsync });
}

test("a photo is saved again as a JPEG, and leaves nothing hidden in it or behind it", async () => {
  await phoneSaves(photoWithLocation());
  const clean = await cleanPhoto("file:///photo.heic");
  expect(saveAsync).toHaveBeenCalledWith(expect.objectContaining({ format: "jpeg" }));
  expect(clean).toEqual(withoutHiddenDetails(photoWithLocation()));
  expect(clean?.length).toBeLessThan(photoWithLocation().length);
  expect(saved.exists).toBe(false);
});

test("a photo that can't be shown to be clean is not used, and its copy goes too", async () => {
  await phoneSaves(new Uint8Array([1, 2, 3]));
  expect(await cleanPhoto("file:///photo.heic")).toBeNull();
  expect(saved.exists).toBe(false);
});

test("something that isn't a photo is not used", async () => {
  mockManipulate.mockImplementation(() => {
    throw new Error("This is not a picture.");
  });
  expect(await cleanPhoto("file:///notes.txt")).toBeNull();
});

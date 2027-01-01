import type * as MapFiles from "./map-files";

jest.mock("expo-file-system", () => jest.requireActual<object>("../../../store/fake-files"));
const mockExtra: { commit?: string } = {};
jest.mock("expo-constants", () => ({ expoConfig: { extra: mockExtra } }));
const mockDownload = jest.fn<Promise<{ localUri: string | null }>, [string]>();
// Like the real one on Android: a picture with a size is never copied to a file, and only has its name.
jest.mock("expo-asset", () => ({
  Asset: class {
    private readonly uri: string;
    private readonly width: number | undefined;
    constructor({ uri, width }: { uri: string; width?: number }) {
      this.uri = uri;
      this.width = width;
    }
    static fromModule() {
      return new this({ uri: "assets_map_light", width: 84 });
    }
    downloadAsync = () =>
      this.width === undefined
        ? mockDownload(this.uri)
        : Promise.resolve({ localUri: "assets_map_light" });
  },
}));

const { existsSync, mkdirSync, readdirSync, writeFileSync } = jest.requireActual<{
  existsSync: (path: string) => boolean;
  mkdirSync: (path: string, options: { recursive: true }) => void;
  readdirSync: (path: string) => string[];
  writeFileSync: (path: string, text: string) => void;
}>("node:fs");
const { Paths } = jest.requireMock<{ Paths: { document: string } }>("expo-file-system");
const all = `${Paths.document.replace("file://", "")}/map-files`;
const carried = `${Paths.document.replace("file://", "")}/carried`;

/** The app opened again. */
function open(): typeof MapFiles {
  let files: typeof MapFiles | undefined;
  jest.isolateModules(() => {
    files = jest.requireActual<typeof MapFiles>("./map-files");
  });
  if (!files) throw new Error("It didn't load.");
  return files;
}

beforeEach(() => {
  mockExtra.commit = "one";
  writeFileSync(carried, "the file");
  mockDownload.mockReset();
  mockDownload.mockResolvedValue({ localUri: `file://${carried}` });
});

test("the letters and icons are copied once for each version of the app", async () => {
  const { prepareMapFiles } = open();
  const [folder, again] = await Promise.all([prepareMapFiles(), prepareMapFiles()]);
  expect(folder).toBe(`file://${all}/one`);
  expect(again).toBe(folder);
  // Nine files of letters and four sheets of icons.
  expect(mockDownload).toHaveBeenCalledTimes(13);
  expect(readdirSync(`${all}/one/fonts/Noto Sans Medium`).sort()).toEqual([
    "0-255.pbf",
    "256-511.pbf",
    "8192-8447.pbf",
  ]);
  expect(readdirSync(`${all}/one/sprites`)).toHaveLength(8);

  await open().prepareMapFiles();
  expect(mockDownload).toHaveBeenCalledTimes(13);

  mockExtra.commit = "two";
  await open().prepareMapFiles();
  expect(mockDownload).toHaveBeenCalledTimes(26);
  expect(readdirSync(all)).toEqual(["two"]);
});

test("a copy that was stopped halfway is made again", async () => {
  mkdirSync(`${all}/one/sprites`, { recursive: true });
  await open().prepareMapFiles();
  expect(mockDownload).toHaveBeenCalledTimes(13);
});

test("a copy that failed is tried again by the next map", async () => {
  mockExtra.commit = "three";
  const { prepareMapFiles } = open();
  mockDownload.mockResolvedValueOnce({ localUri: null });
  await expect(prepareMapFiles()).rejects.toThrow("couldn't open");
  expect(existsSync(`${all}/three/done`)).toBe(false);
  await expect(prepareMapFiles()).resolves.toContain("three");
});

test("a style reads its letters and icons from the phone", () => {
  const { withOwnFiles } = open();
  const style = { version: 8, sources: {}, layers: [] } as const;
  const ours = withOwnFiles(
    { ...style, sources: {}, layers: [], sprite: "https://questing.test/map/one/sprites/dark" },
    "file:///map-files/one",
  );
  expect(ours.glyphs).toBe("file:///map-files/one/fonts/{fontstack}/{range}.pbf");
  expect(ours.sprite).toBe("file:///map-files/one/sprites/dark");
  expect(withOwnFiles({ ...style, sources: {}, layers: [] }, "file:///a")).not.toHaveProperty(
    "sprite",
  );
});

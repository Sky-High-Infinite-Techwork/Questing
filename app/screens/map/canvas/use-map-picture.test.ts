import { act, renderHook, waitFor } from "@testing-library/react-native";

import type { MapStyle } from "./map-files";
import { prepareMapFiles } from "./map-files";
import { plainStyles } from "./map-picture";
import type { MapLook } from "./places";
import { useMapPicture } from "./use-map-picture";

jest.mock("expo-file-system", () => jest.requireActual<object>("../../../store/fake-files"));
jest.mock("./map-files", () => ({
  prepareMapFiles: jest.fn(),
  withOwnFiles: (style: object, folder: string) => ({ ...style, glyphs: folder }),
}));

const server = "https://questing.test";
const styleOf = (look: string) => ({ version: 8, name: look, sources: {}, layers: [] });
/** The tiny file's own edges. Afton is in the middle. */
const area = { bounds: [-111, 42.6, -110.9, 42.8], minzoom: 10 };
/** What each address answers. Anything else has no signal. */
let answers: Record<string, () => Response | Promise<Response>>;
const asked: string[] = [];
const bad = () => new Response(null, { status: 503 });

beforeEach(() => {
  asked.length = 0;
  answers = {
    "styles/light.json": () => Response.json(styleOf("light")),
    "styles/dark.json": () => Response.json(styleOf("dark")),
    "area.json": () => Response.json(area),
    "10/196/377.mvt": () => new Response("tile"),
  };
  jest.mocked(prepareMapFiles).mockReset().mockResolvedValue("file:///own");
  jest.spyOn(globalThis, "fetch").mockImplementation((address) => {
    const path = (address as string).replace(`${server}/map/`, "");
    asked.push(path);
    const answer = answers[path];
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError("No signal"));
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});

const open = (look: MapLook = "light") =>
  renderHook(
    (props: { look: MapLook; hasStarted: boolean }) =>
      useMapPicture(server, props.look, props.hasStarted),
    { initialProps: { look, hasStarted: true } },
  );
const plain = (look: MapLook) => ({ ...plainStyles[look], glyphs: "file:///own" });
const own = (look: string) => ({ ...styleOf(look), glyphs: "file:///own" }) as unknown as MapStyle;

test("with no signal and nothing kept, the plain style stays", async () => {
  answers = {};
  const { result } = await open();
  await waitFor(() => {
    expect(result.current.status).toBe("noSignal");
  });
  expect(result.current.mapStyle).toEqual(plain("light"));
  // It asked for no more than the first thing.
  expect(asked).toEqual(["styles/light.json"]);
});

test("the map starts plain, and gets the whole picture once it has started", async () => {
  const { result, rerender } = await renderHook(
    ({ hasStarted }: { hasStarted: boolean }) => useMapPicture(server, "light", hasStarted),
    { initialProps: { hasStarted: false } },
  );
  // With its own letters from the first moment, or the pins' words hold the map back.
  await waitFor(() => {
    expect(result.current.mapStyle).toEqual(plain("light"));
  });
  expect(result.current.status).toBe("asking");
  expect(asked).toEqual([]);
  await rerender({ hasStarted: true });
  await waitFor(() => {
    expect(result.current.mapStyle).toEqual(own("light"));
  });
  expect(result.current.status).toBe("ready");
  expect(asked).toEqual(["styles/light.json", "area.json", "10/196/377.mvt"]);
  await act(() => result.current.load());
  expect(asked).toHaveLength(3);
});

test.each(["styles/light.json", "area.json", "10/196/377.mvt"])(
  "says the picture failed when the server can't give %s, and tries again when asked",
  async (path) => {
    const good = answers[path];
    answers[path] = bad;
    const { result } = await open();
    await waitFor(() => {
      expect(result.current.status).toBe("failed");
    });
    expect(result.current.mapStyle).toEqual(plain("light"));
    if (good) answers[path] = good;
    await act(() => result.current.load());
    expect(result.current.status).toBe("ready");
    expect(result.current.mapStyle).toEqual(own("light"));
  },
);

test("with no signal, it shows the last style this phone got for that look", async () => {
  const first = await open("dark");
  await waitFor(() => {
    expect(first.result.current.mapStyle).toEqual(own("dark"));
  });
  await first.unmount();
  answers = {};
  const { result } = await open("dark");
  await waitFor(() => {
    expect(result.current.status).toBe("noSignal");
  });
  expect(result.current.mapStyle).toEqual(own("dark"));
});

test("a signal that goes halfway is no signal, not a failed picture", async () => {
  delete answers["area.json"];
  const { result } = await open();
  await waitFor(() => {
    expect(result.current.status).toBe("noSignal");
  });
});

test("another look gets its own style, and going back asks for nothing", async () => {
  const { result, rerender } = await open();
  await waitFor(() => {
    expect(result.current.mapStyle).toEqual(own("light"));
  });
  let arrive: (style: Response) => void = () => undefined;
  answers["styles/dark.json"] = () =>
    new Promise((resolve) => {
      arrive = resolve;
    });
  await rerender({ look: "dark", hasStarted: true });
  expect(result.current.mapStyle).toEqual(plain("dark"));
  arrive(Response.json(styleOf("dark")));
  await waitFor(() => {
    expect(result.current.mapStyle).toEqual(own("dark"));
  });
  asked.length = 0;
  await rerender({ look: "light", hasStarted: true });
  expect(result.current.mapStyle).toEqual(own("light"));
  expect(asked).toEqual([]);
});

test("without its own letters there is no map to show, until they fit on the phone", async () => {
  jest.mocked(prepareMapFiles).mockRejectedValueOnce(new Error("The phone is full."));
  const { result } = await open();
  await waitFor(() => {
    expect(result.current.status).toBe("noLetters");
  });
  expect(result.current.mapStyle).toBeNull();
  expect(asked).toEqual([]);
  await act(() => result.current.load());
  expect(result.current.mapStyle).toEqual(own("light"));
});

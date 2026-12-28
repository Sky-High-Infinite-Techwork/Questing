import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { z } from "zod";

import { type Database, openDatabase } from "./database";
import { newFolder } from "./fake-sqlite";
import { forgetOldKept } from "./kept";
import type { Store } from "./people-store";
import { steps } from "./tables";
import { StoreContext, useKept, useStore } from "./use-kept";

jest.mock("expo-sqlite", () => jest.requireActual<object>("./fake-sqlite"));
jest.mock("expo-secure-store", () => jest.requireActual<object>("./fake-secure-store"));
jest.mock("expo-file-system", () => jest.requireActual<object>("./fake-files"));

const schema = z.object({ title: z.string() });
const DAY = 24 * 60 * 60 * 1000;
let database: Database;

beforeEach(async () => {
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await database.close().catch(() => null); // One test closes it itself.
});

async function openForm() {
  // The hook only reads and writes, so the database stands in for the whole store.
  const store = database as unknown as Store;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StoreContext value={store}>{children}</StoreContext>
  );
  const { result } = await renderHook(() => useKept("posting.draft", { days: 7, schema }), {
    wrapper,
  });
  await waitFor(() => {
    expect(result.current.status).not.toBe("opening");
  });
  return result;
}

test("a form is there when the screen opens again, until it is forgotten", async () => {
  const first = await openForm();
  expect(first.current).toMatchObject({ status: "ready", value: null });
  await act(async () => {
    expect(await first.current.save({ title: "Fence" })).toBe("saved");
  });
  expect(first.current).toMatchObject({ value: { title: "Fence" } });

  const second = await openForm();
  expect(second.current).toMatchObject({ value: { title: "Fence" } });
  await act(async () => {
    await second.current.save(null);
  });
  expect((await openForm()).current).toMatchObject({ status: "ready", value: null });
});

test("a full phone never shows a form as saved", async () => {
  const form = await openForm();
  jest
    .spyOn(database, "write")
    .mockRejectedValue(new Error("Error code 13: database or disk is full"));
  await act(async () => {
    expect(await form.current.save({ title: "Fence" })).toBe("full");
  });
  expect(form.current).toMatchObject({ status: "ready", value: null });
});

test("nothing can be saved once the store is closed", async () => {
  const form = await openForm();
  await database.close();
  await act(async () => {
    expect(await form.current.save({ title: "Fence" })).toBe("failed");
  });
  expect(form.current).toMatchObject({ value: null });
});

test("a store that can't be read is not the same as an empty form", async () => {
  jest.spyOn(database, "read").mockRejectedValue(new Error("Broken"));
  expect((await openForm()).current.status).toBe("failed");
});

test("a form is forgotten after its days, and tidied away", async () => {
  const form = await openForm();
  await act(async () => {
    await form.current.save({ title: "Fence" });
  });
  const start = Date.now();
  const now = jest.spyOn(Date, "now").mockReturnValue(start + 6 * DAY);
  expect((await openForm()).current).toMatchObject({ value: { title: "Fence" } });
  now.mockReturnValue(start + 8 * DAY);
  expect((await openForm()).current).toMatchObject({ value: null });
  await forgetOldKept(database);
  expect(await database.read("SELECT name FROM kept")).toEqual([]);
});

test("a form that no longer fits is left out", async () => {
  await database.write(({ run }) =>
    run("INSERT INTO kept VALUES ('posting.draft', '{\"name\":1}', ?)", Date.now() + DAY),
  );
  expect((await openForm()).current).toMatchObject({ status: "ready", value: null });
});

test("a screen with no open store above it is a mistake, and says so", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  await expect(renderHook(() => useStore())).rejects.toThrow("StoreContext");
});

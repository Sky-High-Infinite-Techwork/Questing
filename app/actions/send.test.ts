// Sends actions against a fake network and checks what comes back.
import { contracts } from "./contracts";
import { createSend } from "./send";

const accountId = "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f";
const wentWrong = {
  ok: false,
  code: "server_error",
  message: "Something went wrong, so this may not have gone through. Check before you try again.",
};
const noSignal = {
  ok: false,
  code: "no_signal",
  message:
    "No answer came back, so this may not have gone through. Check your signal and try again.",
};
const fetchMock = jest.spyOn(globalThis, "fetch");

beforeEach(() => {
  fetchMock.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

function sender(readSessionToken = () => Promise.resolve<string | null>("rowan-token")) {
  return createSend({ serverUrl: "https://questing.test", readSessionToken });
}

function response(status: number, text: () => Promise<string>) {
  return Object.assign(new Response(null, { status }), { text });
}

function serverSays(answer: unknown, status = 200) {
  const text = typeof answer === "string" ? answer : JSON.stringify(answer);
  fetchMock.mockResolvedValue(response(status, () => Promise.resolve(text)));
}

test("sends the input to the action's address with the session token, and returns the data", async () => {
  serverSays({ ok: true, data: { accountId, added: "later" } });
  const result = await sender()("updateProfile", { headline: "Handy" });
  expect(result).toEqual({ ok: true, data: { accountId } });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, sent] = fetchMock.mock.calls[0] ?? [];
  expect(url).toBe("https://questing.test/actions/updateProfile");
  expect(sent).toMatchObject({
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer rowan-token" },
    body: JSON.stringify({ headline: "Handy" }),
  });
});

test("sends no token while signed out", async () => {
  serverSays({ ok: true, data: { expiresAt: "2027-01-04T19:10:00Z" } });
  await sender(() => Promise.resolve(null))("requestLogInCode", { phone: "307-555-0100" });
  expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ "Content-Type": "application/json" });
});

test("passes on the action's own failures and the common ones", async () => {
  for (const code of ["wrong_code", "too_many_tries"]) {
    const failure = { ok: false, code, message: "Try the newest code." };
    serverSays(failure, 422);
    const result = await sender()("logIn", { phone: "307-555-0100", code: "012345" });
    expect(result).toEqual(failure);
  }
});

test("a reply outside the contract never says the action did not happen", async () => {
  const strange = [
    "<h1>504 Gateway Timeout</h1>",
    "",
    "null",
    "[]",
    { ok: true },
    { ok: true, data: { accountId: 7 } },
    { ok: "true", data: { accountId } },
    { ok: false },
    { ok: false, code: "chat_closed", message: "Not one of this action's failures." },
    { ok: false, code: "toString", message: "Not a failure at all." },
    { ok: false, code: "not_found" },
    { ok: false, code: "not_found", message: "  " },
  ];
  for (const answer of strange) {
    serverSays(answer);
    expect(await sender()("updateProfile", {})).toEqual(wentWrong);
  }
});

test("no signal is its own failure", async () => {
  fetchMock.mockRejectedValue(new TypeError("Network request failed"));
  expect(await sender()("updateProfile", {})).toEqual(noSignal);
});

test("losing signal halfway through the answer never says the action did not happen", async () => {
  const text = () => Promise.reject(new TypeError("Network request failed"));
  fetchMock.mockResolvedValue(response(200, text));
  const result = await sender()("updateProfile", {});
  expect(result).toEqual(noSignal);
  expect(result).toMatchObject({ message: expect.stringContaining("may not have") as string });
});

test("stops waiting after 20 seconds", async () => {
  jest.useFakeTimers();
  fetchMock.mockImplementation(
    (_url, sent) =>
      new Promise((_resolve, reject) => {
        sent?.signal?.addEventListener("abort", () => {
          reject(new Error("Aborted"));
        });
      }),
  );
  const answered = jest.fn();
  void sender()("updateProfile", {}).then(answered);
  await jest.advanceTimersByTimeAsync(19_999);
  expect(answered).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(answered).toHaveBeenCalledWith(noSignal);
});

test("a phone that cannot read its token does not send as signed out", async () => {
  const locked = () => Promise.reject(new Error("The secure store is locked"));
  expect(await sender(locked)("updateProfile", {})).toEqual({
    ok: false,
    code: "server_error",
    message: "That didn't go through. Try again.",
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("every shared contract can be sent, and no two share a name", () => {
  const fs = jest.requireActual<{ readdirSync: (path: string) => string[] }>("node:fs");
  const files = fs.readdirSync("../shared/actions").filter((file) => !file.endsWith(".test.ts"));
  const names = files.flatMap((file) =>
    Object.keys(jest.requireActual<object>(`../../shared/actions/${file}`)),
  );
  expect(files.length).toBeGreaterThan(0);
  expect(new Set(names).size).toBe(names.length);
  expect(Object.keys(contracts).sort()).toEqual(names.sort());
});

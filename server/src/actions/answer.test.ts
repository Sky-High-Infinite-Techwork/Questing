// Sends real requests through the one entry point, with a fake sign-in and small handlers.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { ActionInput } from "@questing/shared/action";
import * as accounts from "@questing/shared/actions/accounts";
import * as chat from "@questing/shared/actions/chat";
import * as safety from "@questing/shared/actions/safety";
import * as settings from "@questing/shared/actions/settings";

import { POST } from "../../app/actions/[name]/route.ts";
import { connectDatabase } from "../../prisma/client.ts";
import { answerAction } from "./answer.ts";
import { registerActions, type RegisteredActions, type SignedInPerson } from "./handlers.ts";

const rowan: SignedInPerson = {
  accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f",
  sessionId: "0b9b8f1e-2d57-4c7e-8d0b-6a1f0e9d8c7b",
};
const findPerson = (token: string) => Promise.resolve(token === "rowan-token" ? rowan : null);
// Only a write asks it anything, and those are tested in repeat/. So it never connects here.
const db = connectDatabase("");
const clock = () => new Date("2027-01-04T19:00:00Z");
const message: ActionInput<typeof chat.sendMessage> = {
  messageId: "a3bb189e-8bf9-4c8b-9b8e-3d1f2a4b5c6d",
  chatId: "c56a4180-65aa-42ec-a945-5fd21dec0538",
  text: "  On my way  ",
};

function request(body: BodyInit | null, authorization?: string): Request {
  return new Request("https://questing.test/actions/any", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      ...(authorization === undefined ? {} : { authorization }),
    },
  });
}

async function send(
  actions: RegisteredActions,
  name: string,
  { input, body = JSON.stringify(input), as = "Bearer rowan-token" }: Sent,
) {
  const response = await answerAction(request(body, as), name, { actions, findPerson, db, clock });
  return { status: response.status, answer: (await response.json()) as unknown, response };
}
type Sent = { input?: unknown; body?: string; as?: string };

/** A sendMessage handler that remembers what reached it. */
function chatActions() {
  const reached: unknown[] = [];
  const actions = registerActions(chat, {
    sendMessage: {
      who: "signed_in",
      kind: "safe",
      run: (input, person) => {
        reached.push({ input, person });
        return Promise.resolve({
          ok: true,
          data: { messageId: input.messageId, sentAt: "2027-01-04T19:00:00Z" },
        });
      },
    },
  });
  return { actions, reached };
}

function code(answer: unknown): unknown {
  return (answer as { code?: unknown }).code;
}

await test("a signed-in person's checked input reaches the handler, with who they are", async () => {
  const { actions, reached } = chatActions();
  const { status, answer, response } = await send(actions, "sendMessage", { input: message });
  assert.equal(status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(answer, {
    ok: true,
    data: { messageId: message.messageId, sentAt: "2027-01-04T19:00:00Z" },
  });
  assert.deepEqual(reached, [{ input: { ...message, text: "On my way" }, person: rowan }]);
});

await test("a missing, wrong or badly written sign-in is refused before the handler", async () => {
  const { actions, reached } = chatActions();
  for (const as of ["", "Bearer", "Bearer ", "Bearer stolen", "Basic rowan-token", "rowan-token"]) {
    const { status, answer } = await send(actions, "sendMessage", { input: message, as });
    assert.equal(status, 401, as);
    assert.equal(code(answer), "not_signed_in", as);
  }
  const none = await answerAction(request(JSON.stringify(message)), "sendMessage", {
    actions,
    findPerson,
    db,
    clock,
  });
  assert.equal(none.status, 401);
  assert.deepEqual(reached, []);
});

await test("who is asking cannot be claimed in the input", async () => {
  const { actions, reached } = chatActions();
  await send(actions, "sendMessage", { input: { ...message, accountId: "someone-else" } });
  assert.deepEqual(reached, [{ input: { ...message, text: "On my way" }, person: rowan }]);
});

await test("an action for anyone runs without a sign-in", async () => {
  const actions = registerActions(accounts, {
    requestLogInCode: {
      who: "anyone",
      kind: "safe",
      run: ({ phone }) => {
        assert.equal(phone, "+13075550100");
        return Promise.resolve({ ok: true, data: { expiresAt: "2027-01-04T19:10:00Z" } });
      },
    },
  });
  const sent = { input: { phone: "(307) 555-0100" }, as: "" };
  assert.equal((await send(actions, "requestLogInCode", sent)).status, 200);
});

await test("input that breaks the contract, or is not JSON, is refused before the handler", async () => {
  const { actions, reached } = chatActions();
  const padded = JSON.stringify(message) + " ".repeat(100_000);
  const bodies = ["", "{", "null", "[]", JSON.stringify({ ...message, text: " " }), padded];
  for (const body of bodies) {
    const { status, answer } = await send(actions, "sendMessage", { body });
    assert.equal(status, 400, body.slice(0, 40));
    assert.equal(code(answer), "bad_input", body.slice(0, 40));
  }
  const empty = request(null, "Bearer rowan-token");
  assert.equal(
    (await answerAction(empty, "sendMessage", { actions, findPerson, db, clock })).status,
    400,
  );
  assert.deepEqual(reached, []);
});

await test("another website cannot send an action as plain text", async () => {
  const { actions, reached } = chatActions();
  const plain = request(JSON.stringify(message), "Bearer rowan-token");
  plain.headers.set("content-type", "text/plain");
  const response = await answerAction(plain, "sendMessage", { actions, findPerson, db, clock });
  assert.equal(response.status, 400);
  assert.deepEqual(reached, []);
});

await test("unknown actions are refused, even ones named like built-in object parts", async () => {
  const { actions } = chatActions();
  for (const name of ["setPush", "SendMessage", "constructor", "__proto__", "toString", ""]) {
    const { status, answer } = await send(actions, name, { input: message });
    assert.equal(status, 404, name);
    assert.equal(code(answer), "not_found", name);
  }
});

await test("a section's own failure and its words come back as they are", async () => {
  const refused = { ok: false, code: "chat_closed", message: "This chat has ended." } as const;
  const actions = registerActions(chat, {
    sendMessage: { who: "signed_in", kind: "safe", run: () => Promise.resolve(refused) },
  });
  const { status, answer } = await send(actions, "sendMessage", { input: message });
  assert.equal(status, 422);
  assert.deepEqual(answer, refused);
});

await test("a failure sends only its code and words, and one outside the contract is an error", async (t) => {
  silenceLog(t);
  const answerWith = async (failure: object) => {
    const result = { ok: false, code: "chat_closed", message: "This chat has ended." } as const;
    const actions = registerActions(chat, {
      sendMessage: {
        who: "signed_in",
        kind: "safe",
        run: () => Promise.resolve({ ...result, ...failure }),
      },
    });
    return send(actions, "sendMessage", { input: message });
  };
  const { status, answer } = await answerWith({ internalNote: "Reported by +13075550100" });
  assert.equal(status, 422);
  assert.deepEqual(answer, { ok: false, code: "chat_closed", message: "This chat has ended." });
  assert.equal((await answerWith({ code: "not_allowed" })).status, 403);
  const strange = [
    { code: "wrong_code" },
    { code: "toString" },
    { code: ["not_found"] },
    { message: 7 },
    { message: " " },
    { ok: "false" },
    { ok: 1, data: {} },
    { ok: true },
  ];
  for (const broken of strange) {
    const refused = await answerWith(broken);
    assert.equal(refused.status, 500, JSON.stringify(broken));
    assert.equal(code(refused.answer), "server_error", JSON.stringify(broken));
  }
});

function silenceLog(t: TestContext) {
  const log = t.mock.method(console, "error", () => undefined);
  return () => log.mock.calls.flatMap((call) => call.arguments).join("\n");
}

await test("a crash tells the app nothing and keeps typed words out of the log", async (t) => {
  const logged = silenceLog(t);
  const crash = Object.assign(new Error("bad value\n  at Afton, +13075550100"), { code: "P2002" });
  const actions = registerActions(chat, {
    sendMessage: { who: "signed_in", kind: "safe", run: () => Promise.reject(crash) },
  });
  const { status, answer } = await send(actions, "sendMessage", { input: message });
  assert.equal(status, 500);
  assert.deepEqual(answer, {
    ok: false,
    code: "server_error",
    message: "Something went wrong, so this may not have gone through. Check before you try again.",
  });
  assert.match(
    logged(),
    /^Action sendMessage failed: Error P2002\n {2}at src\/actions\/answer\.test\.ts:/,
  );
  assert.doesNotMatch(logged(), /3075550100|Afton/);
});

await test("the log holds only known labels and places in the server's folder", async (t) => {
  const logged = silenceLog(t);
  const typed =
    "Rowan\n    at Hale (/home/rowan/afton.ts:1:2)\n    at 1 Main Street" +
    `\n    at ${process.cwd()}/rowan@hale.test:1:2`;
  const crashes = [
    {
      error: Object.assign(new Error(typed), { name: "HaleError", code: "ROWAN" }),
      label: "unknown error",
      hasPlaces: true,
    },
    {
      error: Object.assign(new TypeError(typed), { code: "ECONNREFUSED" }),
      label: "TypeError ECONNREFUSED",
      hasPlaces: true,
    },
    {
      error: Object.assign(new Error(typed), { code: 3075550100 }),
      label: "Error",
      hasPlaces: true,
    },
    {
      error: Object.assign(new Error("changed later"), { stack: new Error(typed).stack }),
      label: "Error",
      hasPlaces: false,
    },
  ];
  for (const { error, label, hasPlaces } of crashes) {
    const actions = registerActions(chat, {
      sendMessage: { who: "signed_in", kind: "safe", run: () => Promise.reject(error) },
    });
    await send(actions, "sendMessage", { input: message });
    const [first, ...places] = (logged().split("Action ").at(-1) ?? "").trimEnd().split("\n");
    assert.equal(places.length > 0, hasPlaces);
    assert.equal(first, `sendMessage failed: ${label}`);
    for (const place of places) assert.match(place, /^ {2}at src\/actions\/[a-z.]+\.ts:\d+:\d+$/);
  }
  assert.doesNotMatch(logged(), /rowan|hale|afton|main street|3075550100/i);
});

await test("a failed sign-in lookup is a server error, never a way in", async (t) => {
  silenceLog(t);
  const { actions, reached } = chatActions();
  const response = await answerAction(request("{}", "Bearer rowan-token"), "sendMessage", {
    actions,
    findPerson: () => Promise.reject(new Error("database is down")),
    db,
    clock,
  });
  assert.equal(response.status, 500);
  assert.deepEqual(reached, []);
});

await test("fields outside the contract never leave, and a broken answer is a server error", async (t) => {
  silenceLog(t);
  const answerWith = (data: { accountId: string }) =>
    registerActions(settings, {
      updateProfile: {
        who: "signed_in",
        kind: "safe",
        run: () => Promise.resolve({ ok: true, data }),
      },
    });
  const { accountId } = rowan;
  const extra = { accountId, phone: "+13075550100" };
  const { answer } = await send(answerWith(extra), "updateProfile", { input: {} });
  assert.deepEqual(answer, { ok: true, data: { accountId } });
  const broken = await send(answerWith({ accountId: "7" }), "updateProfile", { input: {} });
  assert.equal(broken.status, 500);
  assert.match(JSON.stringify(broken.answer), /may not have gone through/);
});

function fromApp(version: string | null) {
  const sent = request(JSON.stringify(message), "Bearer rowan-token");
  if (version !== null) sent.headers.set("x-questing-app-version", version);
  return sent;
}

await test("an app that is too old is told to update, before its sign-in is looked at", async () => {
  const { actions, reached } = chatActions();
  const setup = { actions, findPerson: () => assert.fail("looked up the sign-in"), db, clock };
  for (const name of ["sendMessage", "goneSinceThen"]) {
    const response = await answerAction(fromApp("0"), name, setup);
    assert.equal(response.status, 426);
    assert.deepEqual(await response.json(), {
      ok: false,
      code: "update_needed",
      message: "Update Questing to keep going. Anything waiting to send is safe on this phone.",
    });
  }
  assert.deepEqual(reached, []);
});

await test("signing out and every safety action are answered at any app version", async () => {
  const names = ["signOut", ...Object.keys(safety)];
  assert.ok(names.length > 1);
  for (const name of names) {
    // With no handlers here, getting past the version check shows as not_found.
    const response = await answerAction(fromApp("0"), name, {
      actions: {},
      findPerson,
      db,
      clock,
    });
    assert.equal(code(await response.json()), "not_found", name);
  }
});

await test("only an action that says so runs without a sign-in, and it is told there is none", async () => {
  const reached: unknown[] = [];
  const actions = registerActions(settings, {
    signOut: {
      who: "signed_in_or_not",
      kind: "safe",
      run: (input, person) => {
        reached.push({ input, person });
        return Promise.resolve({ ok: true, data: {} });
      },
    },
  });
  const input = { endKey: "key" };
  for (const as of ["Bearer rowan-token", "Bearer ended", ""]) {
    assert.equal((await send(actions, "signOut", { input, as })).status, 200, as);
  }
  assert.deepEqual(reached, [
    { input, person: rowan },
    { input, person: null },
    { input, person: null },
  ]);
  // A key that is there but wrong is refused, so it never counts as no key.
  const { status } = await send(actions, "signOut", { input: { endKey: 5 } });
  assert.equal(status, 400);
  assert.equal(reached.length, 3);
});

await test("an end key does not sign anyone in, in the header or in the input", async () => {
  const { actions, reached } = chatActions();
  for (const as of ["Bearer an-end-key", ""]) {
    const input = { ...message, endKey: "an-end-key" };
    assert.equal((await send(actions, "sendMessage", { input, as })).status, 401, as);
  }
  assert.deepEqual(reached, []);
});

await test("the route answers by the name in its address", async () => {
  const params = Promise.resolve({ name: "sendMessage" });
  const response = await POST(request(JSON.stringify(message)), { params });
  assert.equal(response.status, 404);
  assert.equal(code(await response.json()), "not_found");
});

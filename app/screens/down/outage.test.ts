import { outage } from "./outage";

const now = Date.parse("2026-01-01T10:00:00Z");
const endsAt = "2026-01-01T11:00:00Z";

test("no signal and an unknown connection stay with the normal offline UI", async () => {
  const readNotice = jest.fn();
  for (const online of [false, undefined]) {
    expect(await outage({ online, answered: false }, readNotice, now)).toBeNull();
  }
  expect(readNotice).not.toHaveBeenCalled();
});

test("a response clears the outage without consulting the notice", async () => {
  const readNotice = jest.fn();
  expect(await outage({ online: true, answered: true }, readNotice, now)).toBeNull();
  expect(readNotice).not.toHaveBeenCalled();
});

const down = { online: true, answered: false };
test("an independent notice supplies only the active end time", async () => {
  expect(await outage(down, () => Promise.resolve({ endsAt, extra: "ignored" }), now)).toEqual({
    at: "planned",
    endsAt,
  });
});

test.each([null, { endsAt: "unknown" }, { endsAt: new Date(now).toISOString() }])(
  "missing or expired notice uses the ordinary outage screen",
  async (notice) => {
    expect(await outage(down, () => Promise.resolve(notice), now)).toEqual({ at: "down" });
  },
);

test("a failed notice read still shows the outage", async () => {
  expect(await outage(down, () => Promise.reject(new Error("unavailable")), now)).toEqual({
    at: "down",
  });
});

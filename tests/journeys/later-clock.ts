// Loaded before a server starts, to put its clock DAYS_AHEAD days ahead. Only `serverLater` in world.ts does.
const ahead = Number(process.env.DAYS_AHEAD) * 24 * 60 * 60_000;
if (!(ahead > 0)) throw new Error("DAYS_AHEAD must be a number of days above 0.");

const realNow = Date.now;
const now = () => realNow() + ahead;

// A date made from a written time stays what it is. Only "now" moves.
globalThis.Date = new Proxy(Date, {
  construct: (date, given, made) =>
    Reflect.construct(date, given.length > 0 ? given : [now()], made) as Date,
  apply: (date) => new date(now()).toString(),
  get: (date, name) => (name === "now" ? now : (Reflect.get(date, name) as unknown)),
});

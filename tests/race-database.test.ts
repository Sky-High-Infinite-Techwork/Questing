// Checks the database that tests use when two people act at the same moment.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withRaceDatabase } from "./race-database.ts";

test("it has the fixtures, and transactions sent together all finish", () =>
  withRaceDatabase(async ({ db, poster, worker, paid }) => {
    const makeAdmin = (id: string) =>
      db.$transaction((tx) => tx.account.update({ where: { id }, data: { isAdmin: true } }));
    await Promise.all([makeAdmin(poster.id), makeAdmin(worker.id)]);
    assert.equal(await db.account.count({ where: { isAdmin: true } }), 2);
    assert.equal(paid.posterId, poster.id);
  }));

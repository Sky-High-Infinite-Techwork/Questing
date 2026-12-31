import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { addCard, listCards, makeMain, moveBookedCard, removeCard } from "./cards.ts";

const cardId = randomUUID();
const questId = randomUUID();
const card = {
  cardId,
  brand: "Test",
  lastFour: "0012",
  expiryMonth: 4,
  expiryYear: 2030,
  isMain: true,
};

test("only a setup reference or an owned selection goes in a card request", () => {
  const setupRef = randomUUID();
  assert.deepEqual(addCard.input.parse({ setupRef }), { setupRef });
  assert.throws(() => addCard.input.parse({ setupRef: "unverified" }));
  assert.throws(() => addCard.input.parse({ setupRef, securityCode: "forbidden" }));
  assert.throws(() => listCards.input.parse({ ownerId: randomUUID() }));
  for (const action of [makeMain, removeCard]) {
    assert.deepEqual(action.input.parse({ cardId }), { cardId });
    assert.throws(() => action.input.parse({ cardId, providerRef: "private" }));
  }
});

test("only masked cards and their booking revisions leave the server", () => {
  const bookings = [{ questId, revision: 0 }];
  listCards.output.parse({ cards: [] });
  listCards.output.parse({ cards: [{ ...card, bookings }] });
  for (const extra of [
    { providerRef: "private" },
    { lastFour: "12345" },
    { expiryMonth: 13 },
    { number: "forbidden" },
  ]) {
    assert.throws(() => listCards.output.parse({ cards: [{ ...card, bookings, ...extra }] }));
    assert.throws(() => addCard.output.parse({ ...card, ...extra }));
  }
  assert.throws(() => makeMain.output.parse({ ...card, isMain: false }));
});

test("a move requires the version seen and returns the refreshed selection", () => {
  const choice = { cardId, questId };
  moveBookedCard.input.parse({ ...choice, revision: 0 });
  for (const revision of [undefined, -1, 1.1, 2 ** 31]) {
    assert.throws(() => moveBookedCard.input.parse({ ...choice, revision }));
  }
  moveBookedCard.output.parse({ questId, card, revision: 1 });
  assert.throws(() =>
    moveBookedCard.output.parse({
      questId,
      card: { ...card, providerRef: "private" },
      revision: 1,
    }),
  );
});

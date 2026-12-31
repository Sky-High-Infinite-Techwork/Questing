// Only masked details cross back to the caller. The session supplies the owner.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id } from "../fields.ts";

const selection = z.strictObject({ cardId: id });
const card = selection.extend({
  brand: z.string().regex(/^[A-Za-z][A-Za-z .-]{0,39}$/),
  lastFour: z.string().regex(/^\d{4}$/),
  expiryMonth: z.int().min(1).max(12),
  expiryYear: z.int().min(1000).max(9999),
  isMain: z.boolean(),
});
const revision = z.int32().nonnegative();

/** Read. Each booking carries the revision the caller must echo when switching cards. */
export const listCards = defineAction({
  input: z.strictObject({}),
  output: z.strictObject({
    cards: z.array(
      card.extend({
        bookings: z.array(z.strictObject({ questId: id, revision })),
      }),
    ),
  }),
  failures: [],
});

/** Outside write. The test sheet supplies a one-time setup ID, never card details. */
export const addCard = defineAction({
  input: z.strictObject({ setupRef: id }),
  output: card,
  failures: ["card_expired", "card_declined", "invalid_reference"],
});

/** Local write. Existing bookings keep their selection. */
export const makeMain = defineAction({
  input: selection,
  output: card.extend({ isMain: z.literal(true) }),
  failures: ["card_expired", "card_in_use"],
});

/** Outside write. Refresh the list after detaching the method. */
export const removeCard = defineAction({
  input: selection,
  output: selection,
  failures: ["card_in_use"],
});

/** Outside write. The request ID identifies the same move across retries. */
export const moveBookedCard = defineAction({
  input: selection.extend({ questId: id, revision }),
  output: z.strictObject({ questId: id, card, revision }),
  failures: ["card_expired", "terms_changed", "quest_busy", "hold_failed"],
});

// The contracts for quest chats and notifications.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id, moment, words } from "../fields.ts";

export const sendMessage = defineAction({
  input: z.object({
    /** Made on the phone, so a message sent again after losing signal arrives once. */
    messageId: id,
    chatId: id,
    text: words(2000),
  }),
  output: z.object({ messageId: id, sentAt: moment }),
  failures: ["blocked", "chat_closed", "words_not_allowed"],
});

export const markNotificationsSeen = defineAction({
  input: z.object({}),
  output: z.object({}),
  failures: [],
});

/** Push for this device. The token comes from the phone, once it allows notifications. */
export const setPush = defineAction({
  input: z.object({ pushToken: z.string().min(1).max(500).nullable() }),
  output: z.object({ on: z.boolean() }),
  failures: [],
});

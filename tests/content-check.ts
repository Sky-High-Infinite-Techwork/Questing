// One person who sends words and photos to the check, for its tests.
import type { TestContext } from "node:test";

import { photoType } from "@questing/shared/actions/files";
import type { ContentPlace } from "@questing/shared/choices";
import sharp from "sharp";

import { withTestDatabase } from "./database.ts";
import { fakeServices } from "./services.ts";
import { inTransaction } from "../server/src/actions/repeat/request.ts";
import { sendTap } from "../server/src/actions/repeat/send-tap.ts";
import { takeFile } from "../server/src/files/files.ts";
import { contentCheckActions } from "../server/src/content-check/actions.ts";
import { checkContent } from "../server/src/content-check/check.ts";
import type { Box } from "../server/src/content-check/words.ts";
import type { ContentCheckSetup } from "../server/src/content-check/service.ts";

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
export type World = ReturnType<typeof makeWorld>;

export const makeCheckTest =
  (test: (typeof import("node:test"))["test"]) =>
  (name: string, run: (world: World) => Promise<void>, timeout = 60_000) =>
    test(name, { timeout }, (t) => withTestDatabase((fixture) => run(makeWorld(fixture, t))));

/**
 * A picture in one plain color. Each number up to 7,999 has its own, which making the picture smaller
 * doesn't change.
 */
export const makePicture = (number: number, width = 24, height = 16) =>
  sharp({ create: { width, height, channels: 3, background: colorOf(number) } })
    .jpeg()
    .toBuffer()
    .then((photo) => new Uint8Array(photo));

// The number is written with 20 digits, one in each of the three colors, far enough apart to read back.
const digit = 20;
const apart = 12;
const colorOf = (number: number) => ({
  r: Math.floor(number / digit ** 2) * apart,
  g: (Math.floor(number / digit) % digit) * apart,
  b: (number % digit) * apart,
});

/** Which of those pictures this is, whatever its size. */
export async function numberOf(photo: string | Uint8Array): Promise<number> {
  if (typeof photo === "string") throw new Error("That was words");
  const { channels } = await sharp(photo).stats();
  return channels.reduce((sum, { mean }) => sum * digit + Math.round(mean / apart), 0);
}

function makeWorld({ db, poster, worker }: Fixture, t: TestContext) {
  const logged: string[] = [];
  for (const method of ["error", "info"] as const) {
    t.mock.method(console, method, (...words: unknown[]) => void logged.push(words.join(" ")));
  }
  const { services, moderation, offline, stored } = fakeServices();
  let now = new Date("2027-01-04T19:00:00Z");
  const setup: ContentCheckSetup = {
    db,
    store: services.files,
    clock: () => now,
    moderation: services.moderation,
    wordKey: "a made-up key",
  };
  let picturesMade = 0;
  const pass = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };
  return {
    db,
    poster,
    worker,
    logged,
    services,
    moderation,
    offline,
    stored,
    setup,
    pass,
    check: (
      words: readonly Box[],
      fileIds: readonly string[] = [],
      {
        as = poster.id,
        place = "post",
        ...change
      }: Partial<ContentCheckSetup> & { as?: string; place?: ContentPlace } = {},
    ) => checkContent({ ...setup, ...change }, { accountId: as, place, words, fileIds }),
    agree: async (version: number | null) => {
      pass(1000);
      await db.checkAgreement.create({ data: { accountId: poster.id, version, answeredAt: now } });
    },
    /** A photo that got here. Each is another picture, unless it is given one. */
    addPhoto: async ({
      arrivedAt = now,
      ownerId = poster.id,
      content,
    }: { arrivedAt?: Date | null; ownerId?: string; content?: Uint8Array } = {}) => {
      picturesMade += 1;
      const number = picturesMade;
      const storageKey = `photo-${String(number)}`;
      const photo = content ?? (await makePicture(number));
      stored.set(storageKey, photo);
      const data = {
        ownerId,
        storageKey,
        contentType: "image/jpeg",
        sizeBytes: photo.length,
        createdAt: now,
        arrivedAt,
      };
      return { ...(await db.storedFile.create({ data })), number, content: photo };
    },
    take: (id: string, check: Parameters<typeof takeFile>[1]["check"]) =>
      inTransaction(db, (tx) =>
        takeFile(tx, {
          id,
          ownerId: poster.id,
          questId: null,
          contentTypes: photoType.options,
          check,
          now,
        }),
      ),
    send: async (as: string, name: string, input: object) =>
      sendTap(
        {
          db,
          clock: setup.clock,
          actions: contentCheckActions(setup),
          findPerson: (accountId) => Promise.resolve({ accountId, sessionId: "one" }),
        },
        { name, input, id: null, at: null, as },
      ),
  };
}

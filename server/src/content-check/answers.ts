// What checkContent can answer.
import type { ContentPlace, ContentReason } from "@questing/shared/choices";
import { contentReasonLines } from "@questing/shared/content-reasons";

import { refuse } from "../actions/refuse.ts";
import type { WaitingCode } from "./service.ts";

/** Who sent it, and where it would be seen. */
export interface From {
  readonly accountId: string;
  readonly place: ContentPlace;
}

interface Failure<Code extends string> {
  readonly ok: false;
  readonly code: Code;
  readonly message: string;
}

export type Refused = "words_not_allowed" | "photo_not_allowed" | "file_missing";

export type Answer<Code extends Refused> =
  | { readonly answer: "fine" }
  | { readonly answer: "refused"; readonly failure: Failure<Code> }
  /** The check can't answer, or the person hasn't said yes to it. The same request runs again later. */
  | { readonly answer: "waiting"; readonly failure: Failure<WaitingCode> };

export const fine = { answer: "fine" } as const;

export const waiting = (code: WaitingCode) =>
  ({ answer: "waiting", failure: refuse(code) }) as const;

export const refused = <Code extends Refused>(code: Code, reason: ContentReason | null) =>
  ({
    answer: "refused",
    failure: { ok: false, code, message: contentReasonLines[reason ?? "illegal_or_unsafe"] },
  }) as const;

/** Every photo that can't go up gets this same line, so it never gives away a hold. */
export const photoRefused = refused("photo_not_allowed", "photo_not_allowed");

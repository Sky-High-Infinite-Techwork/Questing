// Provider boundaries for server code. Callers receive only the slots they use.
import type { ServiceTown } from "@questing/shared/service-area";

export interface Services {
  /**
   * Holds a payment, then takes it or lets it go. Every call has one of three answers. It resolves
   * when the thing is done. It rejects with a ServiceRefusal when it was not and never will be by
   * asking again, except where noted. Any other error is unclear: it may have happened. Repeat the
   * same call, but look it up first after 3 unclear answers or 23 hours, because a provider forgets a
   * key after a day. Until then every call does its work once, however often it is repeated.
   */
  payments: {
    /**
     * Reserves whole cents and gives the hold's id. A key names one hold for good, so a new try by
     * the person needs a new key.
     */
    hold(key: string, cents: number): Promise<string>;
    /** Takes the whole hold. When it is declined the hold stays as it was, so it can be tried again. */
    capture(id: string): Promise<void>;
    /** Lets the hold go. It resolves for one that is already gone, because nothing is held. */
    release(id: string): Promise<void>;
    /**
     * Pays the whole captured amount to one worker. When it is declined the money stays captured and
     * unpaid, so it can be tried again.
     */
    payout(id: string, worker: string): Promise<void>;
    /**
     * What happened under this key, or null when nothing did. It changes nothing. It rejects when it
     * can't be sure, so null is never a guess.
     */
    findHold(key: string): Promise<Hold | null>;
    /** The same, by the hold's id. */
    readHold(id: string): Promise<Hold | null>;
  };
  sms: {
    sendCode(phone: string, code: string): Promise<void>;
    /**
     * Texts plain words, such as "your number was changed". There is no key, so repeating an unclear
     * one can text twice.
     */
    sendNotice(phone: string, words: string): Promise<void>;
  };
  push: { send(person: string, message: string): Promise<void> };
  email: {
    /**
     * Sends one email for each key. It resolves when the email was accepted, which doesn't mean it
     * arrived. It rejects with an "invalid" ServiceRefusal for a blank key, address, subject or text,
     * for a line break or other control character in the address or subject, and for a key that was
     * used for a different email, even one that failed. Any other error is unclear: it may have been
     * sent, so repeat the same call. A provider forgets a key after a day, so stop repeating before
     * then. It may never answer, so give it a time limit. Running out of time is unclear too.
     */
    send(key: string, message: Email): Promise<void>;
  };
  weather: {
    /**
     * The weather in a town right now. It goes by the town, never by where a person is. When it
     * rejects, Home shows clear skies.
     */
    now(town: ServiceTown): Promise<Weather>;
  };
  /**
   * Scores words or a photo from 0 to 1 for each kind of problem. Our own rules decide what a score
   * means. Any error counts as no answer, so what was sent waits. It may never answer, so give it a
   * time limit.
   */
  moderation: {
    /** True when what it gets goes to another company, which needs the person's yes first. */
    readonly leavesOurServer: boolean;
    /** Gets only the words, never who wrote them or where they were typed. */
    scoreWords(text: string): Promise<Scores<WordKind>>;
    /** Gets only the picture. */
    scorePhoto(photo: Uint8Array): Promise<Scores<PhotoKind>>;
  };
  identity: {
    /**
     * Gives a page where the person can send their photos. Their newest check is opened again while
     * it can still be used. If it has ended, or there is none, a new one starts. Asking twice gives
     * the same check. It rejects while the newest check is running, and for good once that check
     * passed or found someone under 18. The page address is private, works once, and is never stored.
     */
    openPage(person: string): Promise<{ check: IdCheck; pageUrl: string }>;
    /**
     * The person's newest check and how it stands, or null when they have none. It goes by the
     * person, so it is right even when a reference we stored is old or missing.
     */
    newestCheck(person: string): Promise<{ check: IdCheck; result: IdCheckResult } | null>;
    /**
     * Deletes everything the providers hold on a person, earlier checks included. Only for an account
     * that is closed, because it also clears their failed tries. It resolves when nothing is held,
     * and rejects when that isn't sure, so call it again.
     */
    forget(person: string): Promise<void>;
  };
  /** The one private store for photos and videos. Nothing in it opens without a link from here. */
  files: {
    /**
     * Gives a private link that takes one whole file under this key, and the headers to send with
     * it. A second file under the same key is refused.
     */
    linkToSend(key: string, contentType: string, endsAt: Date): Promise<FileLink>;
    /**
     * Gives a private link that opens the file to anyone who has it, until it ends or the file is
     * shut for the one it was made for. So every opening asks isShut first. A link that goes straight
     * to an outside store can't do that, so a live store's link must come to our server first.
     */
    linkToOpen(key: string, endsAt: Date, madeFor: FileOpener): Promise<string>;
    /** The whole file, or null when it isn't there. */
    read(key: string): Promise<Uint8Array | null>;
    /** Deleting one that isn't there does nothing. */
    delete(key: string): Promise<void>;
  };
}

/** What words can have wrong with them. "illegal" is things like drugs or a weapon for sale. */
export type WordKind =
  | "harassment"
  | "threat"
  | "hate"
  | "sexual"
  | "sexual_minors"
  | "self_harm"
  | "violence"
  | "illegal";

/** What the service can see in a photo. */
export type PhotoKind = "sexual" | "violence" | "self_harm";

export type Scores<Kind extends string> = Readonly<Record<Kind, number>>;

/** The person who sent the file, or anyone else who may see it. */
export type FileOpener = "owner" | "other";

interface FileLink {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** Plain text only. A file, such as a copy of someone's data, goes as a private link in the text. */
export interface Email {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

/** The names the app's scenery uses. */
export type Weather = "clear" | "cloudy" | "rain" | "snow";

/** Points at one check. The photos and what they show stay with the provider that ran it. */
interface IdCheck {
  readonly provider: string;
  readonly id: string;
}

/**
 * How a check stands. "photos_missing" means nothing has been sent yet. The provider's birth date
 * decides "under_18" behind this slot, even when the ID itself is good, and is never passed on.
 * Without a readable birth date, a check never comes out as "passed".
 */
export type IdCheckResult =
  "passed" | "still_checking" | "photos_missing" | "under_18" | "check_failed";

/** What became of the money. Only a captured hold can be paid out, and only to one worker. */
export type Hold = { readonly id: string; readonly cents: number } & (
  | { readonly state: "held" | "declined" | "released" | "expired" }
  | { readonly state: "captured"; readonly paidTo: string | null }
);

/**
 * Why a service said a clear no. "invalid" is a mistake in our own code, such as an unknown id, a
 * changed amount or a second worker, so never repeat that call. The other reasons are only for
 * payments.
 */
export type RefusalReason = "declined" | "expired" | "released" | "captured" | "invalid";

/** A clear no from a service: nothing was done. The message has no private details, so it can be logged. */
export class ServiceRefusal extends Error {
  override readonly name = "ServiceRefusal";
  readonly reason: RefusalReason;

  constructor(reason: RefusalReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

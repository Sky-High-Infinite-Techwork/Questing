// Provider boundaries for server code. Callers receive only the slots they use.
export interface Services {
  payments: {
    // A key names one hold for good. Retrying it is safe until that hold is released. Then use a new key.
    hold(key: string, cents: number): Promise<string>;
    capture(id: string): Promise<void>;
    release(id: string): Promise<void>;
    payout(id: string, worker: string): Promise<void>;
  };
  sms: { sendCode(phone: string, code: string): Promise<void> };
  push: { send(person: string, message: string): Promise<void> };
  identity: {
    /**
     * Gives a page where the person can send their photos. Their last check is opened again while it
     * can still be used. If it can't, or there is none, a new one starts. Asking twice with the same
     * values gives the same check. It rejects while the last check is running, and for good once that
     * check passed or found someone under 18. The page address is private, works once, and is never stored.
     */
    openPage(person: string, last: IdCheck | null): Promise<{ check: IdCheck; pageUrl: string }>;
    result(check: IdCheck): Promise<IdCheckResult>;
    /**
     * Deletes everything the providers hold on a person, earlier checks included. Only for an account
     * that is closed, because it also clears their failed tries. It resolves when nothing is held,
     * and rejects when that isn't sure, so call it again.
     */
    forget(person: string): Promise<void>;
  };
}

/** Points at one check. The photos and what they show stay with the provider that ran it. */
export interface IdCheck {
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

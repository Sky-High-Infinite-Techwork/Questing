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
  identity: { check(person: string): Promise<boolean> };
}

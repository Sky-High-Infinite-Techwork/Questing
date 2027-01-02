// The times that the safety buttons and trip share go by, on the phone and on the server.

const second = 1000;
const minute = 60 * second;

/** How long a person may go between check-ins, in minutes. The setup screen shows only the choices. */
export const checkInMinutes = {
  shortest: 5,
  longest: 240,
  choices: [15, 30, 60],
  usual: 30,
} as const;

/** What the phone does with one tap. */
export const safetySending = {
  /** From the tap. After this the phone stops, so an alert never goes out late. */
  keepTryingMs: 5 * minute,
  giveUpOnOneTryMs: 20 * second,
  /** While the answer says it is still trying, the phone asks again this often. */
  askAgainMs: 2 * second,
  /** How often a phone that is sharing its trip sends its place. */
  sendPlaceEveryMs: 60 * second,
} as const;

/** What the server goes by. A try from a phone that is really there always fits in these. */
export const safetyAccepting = {
  /** From the tap. An alert that would go out at this age or older reaches nobody. */
  tapLastsMs: 6 * minute,
  /** How far the time that a try left the phone may be from the server's clock, either way. */
  clockDifferenceMs: 30 * second,
  /** After the time the screen shows, so a check-in on its way isn't beaten by seconds. */
  lateCheckInMs: 2 * minute,
} as const;

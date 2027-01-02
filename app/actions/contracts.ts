// Every action the app can send, by name.
import * as accounts from "@questing/shared/actions/accounts";
import * as admin from "@questing/shared/actions/admin";
import * as chat from "@questing/shared/actions/chat";
import * as contact from "@questing/shared/actions/contact";
import * as contentCheck from "@questing/shared/actions/content-check";
import * as disputes from "@questing/shared/actions/disputes";
import * as files from "@questing/shared/actions/files";
import * as flags from "@questing/shared/actions/flags";
import * as hiring from "@questing/shared/actions/hiring";
import * as live from "@questing/shared/actions/live";
import * as maps from "@questing/shared/actions/maps";
import * as pay from "@questing/shared/actions/pay";
import * as posting from "@questing/shared/actions/posting";
import * as regulars from "@questing/shared/actions/regulars";
import * as repeat from "@questing/shared/actions/repeat";
import * as safety from "@questing/shared/actions/safety";
import * as search from "@questing/shared/actions/search";
import * as settings from "@questing/shared/actions/settings";
import * as standing from "@questing/shared/actions/standing";
import type { Action } from "@questing/shared/action";

export const contracts = {
  ...accounts,
  ...admin,
  ...chat,
  ...contact,
  ...contentCheck,
  ...disputes,
  ...files,
  ...flags,
  ...hiring,
  ...live,
  ...maps,
  ...pay,
  ...posting,
  ...regulars,
  ...repeat,
  ...safety,
  ...search,
  ...settings,
  ...standing,
};

type Contracts = typeof contracts;

/** The contract files also share a few plain schemas. Those cannot be sent. */
export type ActionName = {
  [Name in keyof Contracts]: Contracts[Name] extends Action ? Name : never;
}[keyof Contracts];

export type ContractOf<Name extends ActionName> = Extract<Contracts[Name], Action>;

// Which unfinished features this server has switched on, from its QUESTING_FLAGS setting.
import { type FlagName, flagNames } from "@questing/shared/flags/names";

export type Flags = Readonly<Record<FlagName, boolean>>;

/**
 * The setting is a list like "video, tips". An unknown name stops here, so a misspelled one is never
 * just off without anyone noticing. The reason names the setting, never its value.
 */
export function readFlags(setting = ""): Flags {
  const on = setting
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const known: readonly string[] = flagNames;
  if (!on.every((name) => known.includes(name))) {
    throw new Error(
      `QUESTING_FLAGS has a name this server doesn't know. It knows: ${known.join(", ")}.`,
    );
  }
  return Object.fromEntries(flagNames.map((name) => [name, on.includes(name)])) as Flags;
}

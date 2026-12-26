/** Use trusted configuration to hide unfinished features. Always check permissions separately. */
export function isFeatureEnabled(
  name: string,
  flags?: Readonly<Record<string, unknown>> | null,
): boolean {
  return name.trim() !== "" && flags != null && Object.hasOwn(flags, name) && flags[name] === true;
}

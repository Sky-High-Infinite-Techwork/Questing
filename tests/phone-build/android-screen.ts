// Reads what `adb exec-out uiautomator dump /dev/tty` says is on an Android phone's screen.

/** True when the app itself shows some words. The phone's own clock and pop-ups don't count. */
export function showsWords(screen: string, appId: string): boolean {
  return (screen.match(/<node [^>]*>/g) ?? []).some(
    (node) => node.includes(` package="${appId}"`) && / text="[^"]*\w[^"]*"/.test(node),
  );
}

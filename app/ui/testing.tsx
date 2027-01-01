// What every test of a shared part needs around it.
import { render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ThemeProvider } from "../theme/theme";

export function show(parts: ReactNode) {
  return render(
    <ThemeProvider>
      <SafeAreaProvider>{parts}</SafeAreaProvider>
    </ThemeProvider>,
  );
}

/** The outline of the check that shows something is picked. */
export const CHECK = "M19.5 6.8 9.8 16.8 4.8 11.9";

/** The outline of every shape drawn in a control, without its colors. */
export function outlines(role: "checkbox" | "radio", name: string): string[] {
  const drawn: string[] = [];
  const look = (node: ReturnType<typeof screen.toJSON>) => {
    if (node === null || typeof node === "string") return;
    if (Array.isArray(node)) {
      node.forEach(look);
      return;
    }
    if (typeof node.props.d === "string") drawn.push(node.props.d);
    node.children.forEach((child) => {
      look(typeof child === "string" ? null : child);
    });
  };
  look(screen.getByRole(role, { name }).toJSON());
  return drawn;
}

// What every test of a shared part needs around it.
import { render } from "@testing-library/react-native";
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

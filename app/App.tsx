// The root of the phone app.
import { Shell } from "./shell/shell";
import { ThemeProvider } from "./theme/theme";

export default function App() {
  if (process.env.EXPO_PUBLIC_QUESTING_JOURNEY === "1") throw new Error("Broken on purpose");
  return (
    <ThemeProvider>
      <Shell />
    </ThemeProvider>
  );
}

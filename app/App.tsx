// The root of the phone app.
import { Shell } from "./shell/shell";
import { ThemeProvider } from "./theme/theme";

export default function App() {
  return (
    <ThemeProvider>
      <Shell />
    </ThemeProvider>
  );
}

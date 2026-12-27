// The root of the phone app.
import { BuildInfoProvider } from "./build-info/build-info";
import { Shell } from "./shell/shell";
import { ThemeProvider } from "./theme/theme";

export default function App() {
  return (
    <ThemeProvider>
      <BuildInfoProvider>
        <Shell />
      </BuildInfoProvider>
    </ThemeProvider>
  );
}

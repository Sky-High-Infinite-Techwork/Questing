// The root of the phone app.
import Constants from "expo-constants";
import { useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { BuildInfoProvider } from "./build-info/build-info";
import { createSignIn } from "./session/sign-in";
import { SignInContext } from "./session/use-sign-in";
import { FrontDoor } from "./shell/front-door";
import { ThemeProvider } from "./theme/theme";

/** From QUESTING_SERVER_URL, through app.config.ts. Without one, it is the server on this computer. */
const address: unknown = Constants.expoConfig?.extra?.serverUrl;
const serverUrl = typeof address === "string" ? address : "http://localhost:3000";

export default function App() {
  const [signIn] = useState(() => createSignIn({ serverUrl, onKnown: () => undefined }));
  return (
    <ThemeProvider>
      <BuildInfoProvider>
        <SafeAreaProvider>
          <SignInContext value={signIn}>
            <FrontDoor />
          </SignInContext>
        </SafeAreaProvider>
      </BuildInfoProvider>
    </ThemeProvider>
  );
}

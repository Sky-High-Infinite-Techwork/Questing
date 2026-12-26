// The root of the phone app.
import { useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { createSignIn } from "./session/sign-in";
import { SignInContext } from "./session/use-sign-in";
import { FrontDoor } from "./shell/front-door";
import { ThemeProvider } from "./theme/theme";

/** Expo puts the address in when it bundles the app. Without one, it is the server on this computer. */
const address: unknown = process.env.EXPO_PUBLIC_QUESTING_SERVER_URL;
const serverUrl = typeof address === "string" ? address : "http://localhost:3000";

export default function App() {
  const [signIn] = useState(() => createSignIn(serverUrl));
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <SignInContext value={signIn}>
          <FrontDoor />
        </SignInContext>
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

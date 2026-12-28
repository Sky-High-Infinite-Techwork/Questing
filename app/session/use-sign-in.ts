// Gives screens the person signed in on this phone.
import { createContext, use, useSyncExternalStore } from "react";

import type { Place, SignIn } from "./sign-in";

export const SignInContext = createContext<SignIn | null>(null);

export function useSignIn(): SignIn & { place: Place } {
  const signIn = use(SignInContext);
  if (!signIn) throw new Error("useSignIn needs a SignInContext above it.");
  const place = useSyncExternalStore(signIn.subscribe, signIn.getPlace);
  return { ...signIn, place };
}

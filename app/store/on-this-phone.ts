// How everything here goes into the phone's secure store: readable after the first unlock, and never
// on another phone. A copy of the saved files is useless anywhere else.
import { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, type SecureStoreOptions } from "expo-secure-store";

export const onThisPhone: SecureStoreOptions = {
  keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

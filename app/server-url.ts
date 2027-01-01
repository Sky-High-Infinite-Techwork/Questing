// Where the app finds the server: from QUESTING_SERVER_URL, through app.config.ts. Without one, it is
// the server on this computer.
import Constants from "expo-constants";

const address: unknown = Constants.expoConfig?.extra?.serverUrl;

export const serverUrl = typeof address === "string" ? address : "http://localhost:3000";

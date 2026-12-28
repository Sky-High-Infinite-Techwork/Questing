import { addNetworkStateListener, type NetworkState, NetworkStateType } from "expo-network";
import { AppState, type AppStateStatus } from "react-native";

import { onGoodMoment } from "./good-moments";

jest.mock("expo-network", () => ({
  addNetworkStateListener: jest.fn(),
  NetworkStateType: { WIFI: "WIFI", CELLULAR: "CELLULAR", NONE: "NONE" },
}));

const wifi = { type: NetworkStateType.WIFI, isConnected: true };
const mobileData = { type: NetworkStateType.CELLULAR, isConnected: true };
const nothing = { type: NetworkStateType.NONE, isConnected: false };

function start() {
  const tryNow = jest.fn();
  const removeApp = jest.fn();
  const removeNetwork = jest.fn();
  let sayApp: (state: AppStateStatus) => void = jest.fn();
  let sayNetwork: (state: NetworkState) => void = jest.fn();
  jest.spyOn(AppState, "addEventListener").mockImplementation((_, listener) => {
    sayApp = listener;
    return { remove: removeApp };
  });
  jest.mocked(addNetworkStateListener).mockImplementation((listener) => {
    sayNetwork = listener;
    return { remove: removeNetwork };
  });
  const stop = onGoodMoment(tryNow);
  return { tryNow, sayApp, sayNetwork, stop, removeApp, removeNetwork };
}

test("a network that comes back is worth one try, on Wi-Fi or mobile data", () => {
  const { tryNow, sayNetwork } = start();
  sayNetwork(nothing);
  expect(tryNow).toHaveBeenCalledTimes(0);
  sayNetwork(mobileData);
  sayNetwork(mobileData);
  expect(tryNow).toHaveBeenCalledTimes(1);
  sayNetwork(wifi);
  expect(tryNow).toHaveBeenCalledTimes(2);
  sayNetwork(nothing);
  sayNetwork(wifi);
  expect(tryNow).toHaveBeenCalledTimes(3);
});

test("opening the app is worth a try, and leaving it is not", () => {
  const { tryNow, sayApp } = start();
  sayApp("background");
  expect(tryNow).toHaveBeenCalledTimes(0);
  sayApp("active");
  expect(tryNow).toHaveBeenCalledTimes(1);
});

test("it stops listening to both", () => {
  const { stop, removeApp, removeNetwork } = start();
  stop();
  expect(removeApp).toHaveBeenCalled();
  expect(removeNetwork).toHaveBeenCalled();
});

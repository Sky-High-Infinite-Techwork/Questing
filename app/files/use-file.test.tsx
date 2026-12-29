// Shows a photo on a screen that comes and goes, with a signal that does too.
import { NavigationContainer } from "@react-navigation/native";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { Button, Text } from "react-native";

import { show } from "../ui/testing";
import type { Files, OpenedFile } from "./open-files";
import { FilesContext, useFile } from "./use-file";

jest.mock("../outbox/good-moments", () => ({ onGoodMoment: () => jest.fn() }));
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual<object>("@react-navigation/native"),
  useIsFocused: () => true,
}));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

function Photo() {
  const file = useFile("photo");
  return (
    <>
      <Text>{file.status === "ready" ? file.uri : file.status}</Text>
      <Button title="Try again" onPress={file.onRetry} />
    </>
  );
}

test("it shows each change, and tries again by itself and when asked", async () => {
  jest.useFakeTimers();
  let file: OpenedFile = { status: "failed", why: "noSignal" };
  let tell = () => {};
  const load = jest.fn(() => Promise.resolve());
  const stop = jest.fn();
  const files: Files = {
    look: () => file,
    watch: (_, onChange) => {
      tell = onChange;
      return stop;
    },
    load,
    close: jest.fn(),
  };
  const { unmount } = await show(
    <NavigationContainer>
      <FilesContext value={files}>
        <Photo />
      </FilesContext>
    </NavigationContainer>,
  );
  expect(load).toHaveBeenCalledTimes(1);
  await act(() => jest.advanceTimersByTimeAsync(30_000));
  expect(load).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByText("Try again"));
  expect(load).toHaveBeenCalledTimes(3);
  await act(() => {
    file = { status: "ready", uri: "file:///photo.jpg" };
    tell();
  });
  expect(screen.getByText("file:///photo.jpg")).toBeOnTheScreen();
  await act(() => jest.advanceTimersByTimeAsync(90_000));
  expect(load).toHaveBeenCalledTimes(3);
  await unmount();
  expect(stop).toHaveBeenCalled();
  jest.useRealTimers();
});

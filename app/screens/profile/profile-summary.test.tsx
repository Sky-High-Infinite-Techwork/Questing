// Synthetic fixtures exercise the visible and accessible profile surface.
import { fireEvent, render, screen } from "@testing-library/react-native";

import { ThemeProvider } from "../../theme/theme";
import { ProfileSummary } from "./profile-summary";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));

const details = {
  name: "Ren Finch",
  initials: "RF",
  town: "Pine Crossing",
  headline: "Garden helper",
  about: "I grow herbs.",
  privateEmail: "hidden@example.invalid",
  individualReview: "Private rating marker",
};

test("the owner can edit About even before adding a bio", async () => {
  const edit = jest.fn();
  await render(
    <ProfileSummary state="owner" details={{ name: "Sam", initials: "S" }} onEdit={edit} />,
    { wrapper: ThemeProvider },
  );
  expect(screen.getByRole("header", { name: "About" })).toBeVisible();
  await fireEvent.press(screen.getByRole("button", { name: "Edit" }));
  expect(edit).toHaveBeenCalledTimes(1);
});

test("visitors get public fields and a new score without controls or private markers", async () => {
  await render(<ProfileSummary state="visitor" details={details} />, { wrapper: ThemeProvider });
  expect(screen.getByRole("header", { name: details.name })).toBeVisible();
  for (const text of [details.headline, details.town, details.about]) {
    expect(screen.getByText(text)).toBeVisible();
  }
  expect(screen.getByLabelText("Public score, New")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
  for (const marker of [details.privateEmail, details.individualReview]) {
    expect(screen.queryByText(marker)).toBeNull();
    expect(screen.queryByLabelText(marker)).toBeNull();
  }
});

test("a visitor without a bio has no empty About section", async () => {
  await render(<ProfileSummary state="visitor" details={{ name: "Ari", initials: "A" }} />, {
    wrapper: ThemeProvider,
  });
  expect(screen.queryByText("About")).toBeNull();
});

test.each(["loading", "offline", "unavailable", "failed"] as const)(
  "drops visitor details immediately when %s",
  async (state) => {
    const retry = jest.fn();
    const view = await render(<ProfileSummary state="visitor" details={details} />, {
      wrapper: ThemeProvider,
    });
    await view.rerender(
      state === "failed" ? (
        <ProfileSummary state="failed" onRetry={retry} />
      ) : (
        <ProfileSummary state={state} />
      ),
    );
    for (const text of Object.values(details)) {
      expect(screen.queryByText(text, { includeHiddenElements: true })).toBeNull();
      expect(screen.queryByLabelText(text)).toBeNull();
    }
    expect(screen.queryByLabelText("Public score, New")).toBeNull();
    if (state === "loading")
      expect(screen.getByRole("progressbar", { name: "Loading profile" })).toBeVisible();
    if (state === "offline")
      expect(screen.getByText("No signal. Connect to do this.")).toBeVisible();
    if (state === "unavailable") expect(screen.getByText("Waiting for sign-off")).toBeVisible();
    if (state === "failed") {
      await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
      expect(retry).toHaveBeenCalledTimes(1);
    }
  },
);

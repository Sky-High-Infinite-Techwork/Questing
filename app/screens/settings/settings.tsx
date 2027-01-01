// Register these pages in the caller's stack, keyed by page, so Back preserves the previous screen.
import type { accountStanding } from "@questing/shared/standing";
import Constants from "expo-constants";
import type { ReactElement, ReactNode } from "react";
import { Pressable, type RefreshControlProps, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { z } from "zod";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Button } from "../../ui/button";
import { Empty, LoadProblem } from "../../ui/states";
import { Contact, type ContactFixture } from "./account/contact";
import { Help, SupportLink } from "./help/help";
import { Permissions } from "./permissions/permissions";
import { OfflineSignOut, type SignOutFixture } from "./sign-out/sign-out";
import { SignedInPhones, type PhoneList } from "./signed-in-phones";

const legal = ["Terms of Service", "Privacy Policy", "Community guidelines"] as const;
export type SettingsPage =
  | "Settings"
  | "Email"
  | "Phone"
  | "Notifications"
  | "Help and support"
  | "Phone permissions"
  | "Signed-in phones"
  | "About Questing"
  | "Open source licenses"
  | "Copyright complaints"
  | (typeof legal)[number];

interface Props {
  page: SettingsPage;
  open: (page: SettingsPage) => void;
  onBack: () => void;
  openSupport?: (() => boolean) | undefined;
  openReport?: () => boolean;
  openTrustLine?: () => boolean;
  retrySettings?: () => void;
  offline?: boolean;
  account?: string;
  signOut?: SignOutFixture;
  phoneList?: PhoneList;
  email?: ContactFixture;
  phone?: ContactFixture & { account: string; standing: z.infer<typeof accountStanding> };
}
const area = "Lincoln County, Wyoming";
const version = Constants.expoConfig?.version;

export function Settings({
  page,
  open,
  onBack,
  openSupport,
  openReport,
  openTrustLine,
  retrySettings,
  offline,
  account,
  signOut,
  phoneList,
  email,
  phone,
}: Props) {
  const { colors, card } = useTheme();
  const showPhone = account?.trim() && phone?.account === account && phone.standing === "fine";
  function links(...names: SettingsPage[]) {
    return (
      <View style={[card, { paddingHorizontal: 16 }]}>
        {names.map((name, index) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityLabel={name}
            onPress={() => {
              open(name);
            }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              minHeight: 54,
              gap: 12,
              paddingVertical: 12,
              borderTopWidth: index ? 1 : 0,
              borderColor: colors.line,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text kind="label" style={{ flex: 1 }}>
              {name}
            </Text>
            <Text kind="title" color="muted" accessible={false}>
              ›
            </Text>
          </Pressable>
        ))}
      </View>
    );
  }
  const report = <SupportLink label="Report a problem" open={openReport} />;
  const details = (
    <Text color="muted">
      {version && `Version ${version} · `}
      {area}
    </Text>
  );
  const unavailable = offline ? (
    <Empty title="Connect to load your settings." />
  ) : retrySettings ? (
    <LoadProblem what="your settings" onRetry={retrySettings} />
  ) : (
    <Empty title="Couldn’t load your settings." />
  );
  function content() {
    switch (page) {
      case "Settings":
      case "Notifications":
        return (
          <>
            {page === "Settings" && (showPhone ? links("Phone", "Email") : links("Email"))}
            {unavailable}
            {page === "Settings" && (
              <Text kind="heading" accessibilityRole="header">
                Notifications
              </Text>
            )}
            {links("Phone permissions")}
            <Text kind="heading" accessibilityRole="header">
              Support
            </Text>
            {links("Help and support", ...legal, "About Questing")}
            {page === "Settings" && links("Signed-in phones")}
            {report}
            {page === "Settings" &&
              offline === true &&
              account?.trim() &&
              signOut?.account === account && <OfflineSignOut {...signOut} />}
            {details}
          </>
        );
      case "Signed-in phones":
        return <SignedInPhones account={account} list={phoneList} offline={offline} />;
      case "Phone permissions":
        return <Permissions />;
      case "Help and support":
        return <Help chat={openSupport} report={openReport} trust={openTrustLine} />;
      case "About Questing":
        return (
          <>
            {details}
            {links(...legal, "Open source licenses")}
            <Text>Map data © OpenStreetMap contributors. Map tiles by Protomaps.</Text>
          </>
        );
      case "Open source licenses":
        return (
          <View style={[card, { padding: 16, gap: 12 }]}>
            {[
              "OpenStreetMap data · ODbL",
              "Protomaps · BSD-3-Clause",
              "MapLibre · BSD-3-Clause",
              "React Native · MIT",
              "National Park typeface · OFL 1.1",
            ].map((line) => (
              <Text key={line}>{line}</Text>
            ))}
          </View>
        );
      case "Community guidelines":
        return (
          <>
            <Text kind="heading">How we treat each other</Text>
            <View style={[card, { padding: 16, gap: 12 }]}>
              <Text kind="label">Safety and respect</Text>
              <Text kind="label">Ratings</Text>
              <Text kind="label">Strikes and closed accounts</Text>
              {/* SIGN-OFF S8 / S4: keep rules and legal details out of this groundwork. */}
              <Text color="muted">Waiting for sign-off</Text>
            </View>
            {links("Copyright complaints")}
            {report}
          </>
        );
      case "Copyright complaints":
      case "Terms of Service":
      case "Privacy Policy":
        // SIGN-OFF S4: no draft agreements or unconfirmed addresses.
        return <Empty title="Waiting for sign-off" />;
    }
  }
  const frame = (body: ReactNode, refreshControl?: ReactElement<RefreshControlProps>) => (
    <Page page={page} onBack={onBack} refreshControl={refreshControl}>
      {body}
    </Page>
  );
  if (page === "Phone" && !showPhone) return frame(<Empty title="Couldn’t load your settings." />);
  if (page === "Phone" || page === "Email") {
    return (
      <Contact
        key={`${page}:${account ?? ""}`}
        page={page}
        account={account}
        fixture={page === "Phone" ? phone : email}
        offline={offline}
        frame={frame}
      />
    );
  }
  return frame(content());
}

function Page({
  page,
  onBack,
  children,
  refreshControl,
}: Pick<Props, "page" | "onBack"> & {
  children: ReactNode;
  refreshControl: ReactElement<RefreshControlProps> | undefined;
}) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <ScrollView
      testID={page === "Email" || page === "Phone" ? page : undefined}
      refreshControl={refreshControl}
      style={{ backgroundColor: colors.background }}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={{
        paddingHorizontal: 18,
        paddingTop: top + 12,
        paddingBottom: bottom + 24,
        gap: 16,
      }}
    >
      <View style={{ alignItems: "flex-start" }}>
        <Button size="small" kind="plain" label="Back" onPress={onBack} />
      </View>
      <Text accessibilityRole="header" kind="screenTitle">
        {page}
      </Text>
      {children}
    </ScrollView>
  );
}

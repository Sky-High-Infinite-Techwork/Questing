// The root of the phone app. The tabs and navigation (F4, part 2) replace this bare screen.
import { StatusBar } from "expo-status-bar";
import { View } from "react-native";

import { Text } from "./theme/text";
import { ThemeProvider, useTheme } from "./theme/theme";

export default function App() {
  return (
    <ThemeProvider>
      <FirstScreen />
    </ThemeProvider>
  );
}

function FirstScreen() {
  const { colorMode, colors } = useTheme();
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.background,
      }}
    >
      <Text kind="screenTitle" accessibilityRole="header">
        Questing
      </Text>
      <StatusBar style={colorMode === "dark" ? "light" : "dark"} />
    </View>
  );
}

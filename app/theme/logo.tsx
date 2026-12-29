// The mountain and sun, for a rounded tile in the accent color.
import Svg, { Circle, Path } from "react-native-svg";

import { useTheme } from "./theme";

export function Logo({ size }: { size: number }) {
  const { colors } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx="16.2" cy="8.6" r="3" fill={colors.gold} />
      <Path d="M2.5 19.5 9.5 8 13 13.5 15.5 10 21.5 19.5z" fill={colors.onAccent} />
    </Svg>
  );
}

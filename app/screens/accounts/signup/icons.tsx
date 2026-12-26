// The icons on the sign-up screens, drawn from the Phase 1 design.
import type { ReactNode } from "react";
import Svg, { Circle, Defs, G, Mask, Path } from "react-native-svg";

import { useTheme } from "../../../theme/theme";

const shapes = {
  back: ({ color }) => <Line d="M14.5 18l-6-6 6-6" color={color} width={2.6} />,
  check: ({ color }) => <Line d="M19.5 6.8 9.8 16.8 4.8 11.9" color={color} width={3} />,
  lock: ({ color }) => (
    <>
      <Line d="M7.8 11V7.6a4.2 4.2 0 0 1 8.4 0V11" color={color} width={2.4} opacity={0.42} />
      <Defs>
        <Mask id="keyhole" maskUnits="userSpaceOnUse" width={24} height={24}>
          <Path d="M0 0h24v24H0z" fill="white" />
          <Line d="M12 14.4v2.6" color="black" width={2.6} />
        </Mask>
      </Defs>
      <G mask="url(#keyhole)">
        <Path
          d="M7.5 10h9a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3V13a3 3 0 0 1 3-3z"
          fill={color}
        />
      </G>
    </>
  ),
  minus: ({ color }) => <Line d="M5 12h14" color={color} width={2.8} />,
  plus: ({ color }) => <Line d="M12 5v14M5 12h14" color={color} width={2.8} />,
  star: ({ color }) => (
    <Path
      d="M12 2.2c.5 0 .9.3 1.1.7l2.2 4.8 5.2.7c1 .1 1.4 1.4.7 2.1l-3.8 3.6 1 5.2c.2 1-.9 1.8-1.8 1.3L12 18l-4.6 2.6c-.9.5-2-.3-1.8-1.3l1-5.2-3.8-3.6c-.7-.7-.3-2 .7-2.1l5.2-.7 2.2-4.8c.2-.4.6-.7 1.1-.7z"
      fill={color}
    />
  ),
} satisfies Record<string, (props: { color: string }) => ReactNode>;

export type IconName = keyof typeof shapes;

export function Icon({ name, color, size }: { name: IconName; color: string; size: number }) {
  const Shape = shapes[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Shape color={color} />
    </Svg>
  );
}

/** The mountain and sun, for a rounded tile in the accent color. */
export function Logo({ size }: { size: number }) {
  const { colors } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx="16.2" cy="8.6" r="3" fill={colors.gold} />
      <Path d="M2.5 19.5 9.5 8 13 13.5 15.5 10 21.5 19.5z" fill={colors.onAccent} />
    </Svg>
  );
}

interface LineProps {
  d: string;
  color: string;
  width: number;
  opacity?: number;
}

function Line({ d, color, width, opacity = 1 }: LineProps) {
  return (
    <Path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={opacity}
    />
  );
}

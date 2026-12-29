// The icons on step 2 of a post, drawn from the Phase 1 design.
import type { ReactNode } from "react";
import Svg, { Defs, G, Mask, Path } from "react-native-svg";

const shapes = {
  alert: ({ color }) => (
    <>
      <Defs>
        <Mask id="options-alert" maskUnits="userSpaceOnUse" width={24} height={24}>
          <Path d="M0 0h24v24H0z" fill="white" />
          <Line d="M12 7.4v5M12 16.4h.01" color="black" width={2.7} />
        </Mask>
      </Defs>
      <G mask="url(#options-alert)">
        <Path
          d="M12.7 1.9c-.4-.2-.9-.2-1.4 0L4.6 4.4c-.8.3-1.3 1-1.3 1.8v5.6c0 5 3.8 8.7 8.1 10.4.4.1.8.1 1.2 0 4.3-1.7 8.1-5.4 8.1-10.4V6.2c0-.8-.5-1.5-1.3-1.8z"
          fill={color}
        />
      </G>
    </>
  ),
  plus: ({ color }) => <Line d="M12 5v14M5 12h14" color={color} width={2.8} />,
  remove: ({ color }) => <Line d="M6.5 6.5l11 11M17.5 6.5l-11 11" color={color} width={2.8} />,
  spark: ({ color }) => (
    <Path
      d="M11 3.2c.4-1.1 1.9-1.1 2.3 0l1.5 4.4c.2.7.7 1.2 1.4 1.4l4.2 1.5c1.1.4 1.1 1.9 0 2.3l-4.2 1.5c-.7.2-1.2.7-1.4 1.4l-1.5 4.2c-.4 1.1-1.9 1.1-2.3 0l-1.5-4.2c-.2-.7-.7-1.2-1.4-1.4l-4.2-1.5c-1.1-.4-1.1-1.9 0-2.3L8.1 9c.7-.2 1.2-.7 1.4-1.4z"
      fill={color}
    />
  ),
  tools: ({ color }) => (
    <Path
      d="M20.9 6.2c.4-.4 1.1-.2 1.2.4.5 2-.1 4.1-1.6 5.6-1.5 1.5-3.6 2-5.5 1.6l-6.7 6.8a2.9 2.9 0 0 1-4.1-4.1l6.8-6.7c-.5-1.9.1-4 1.6-5.5C14.1 2.8 16.2 2.2 18.2 2.7c.6.1.8.8.4 1.2l-2.7 2.7.5 2 2 .5z"
      fill={color}
    />
  ),
} satisfies Record<string, (props: { color: string }) => ReactNode>;

interface Props {
  name: keyof typeof shapes;
  color: string;
  size: number;
}

export function Icon({ name, color, size }: Props) {
  const Shape = shapes[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Shape color={color} />
    </Svg>
  );
}

function Line({ d, color, width }: { d: string; color: string; width: number }) {
  return (
    <Path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

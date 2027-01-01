// The icons on the paused and closed account pages, drawn from the Phase 1 design. The
// check and the clock are shared ones.
import type { ReactNode } from "react";
import Svg, { Defs, G, Mask, Path } from "react-native-svg";

const shapes = {
  data: ({ color }) => (
    <>
      <Path d="M4 5.8C4 3.8 7.6 2.2 12 2.2s8 1.6 8 3.6-3.6 3.6-8 3.6-8-1.6-8-3.6z" fill={color} />
      <Path
        d="M4 9c1.6 1.4 4.6 2.3 8 2.3S18.4 10.4 20 9v4c0 2-3.6 3.6-8 3.6S4 15 4 13z"
        fill={color}
        opacity={0.6}
      />
      <Path
        d="M4 16c1.6 1.4 4.6 2.3 8 2.3s6.4-.9 8-2.3v2.4c0 2-3.6 3.6-8 3.6s-8-1.6-8-3.6z"
        fill={color}
        opacity={0.4}
      />
    </>
  ),
  heart: ({ color }) => (
    <Path
      d="M12 21.2c-.4 0-.7-.1-1-.3C5.6 17.2 2 13.6 2 9.3 2 6 4.5 3.6 7.5 3.6c1.8 0 3.4.9 4.5 2.3 1.1-1.4 2.7-2.3 4.5-2.3C19.5 3.6 22 6 22 9.3c0 4.3-3.6 7.9-9 11.6-.3.2-.6.3-1 .3z"
      fill={color}
    />
  ),
  help: ({ color }) => (
    <>
      <Path
        d="M12 14.3c-.3 0-.6-.1-.9-.3-3.4-2.3-5.6-4.5-5.6-7.1 0-2.1 1.6-3.7 3.5-3.7 1.2 0 2.3.6 3 1.5.7-.9 1.8-1.5 3-1.5 1.9 0 3.5 1.6 3.5 3.7 0 2.6-2.2 4.8-5.6 7.1-.3.2-.6.3-.9.3z"
        fill={color}
      />
      <Path
        d="M2 14.3h3.6c1 0 1.9.3 2.7.9l1 .8h3.9a1.7 1.7 0 0 1 0 3.4H10h4.1l5-2.6c1-.5 2.2-.1 2.7.8.4.8.1 1.7-.6 2.2l-5.4 3c-.6.3-1.2.5-1.9.5H2z"
        fill={color}
        opacity={0.5}
      />
    </>
  ),
  info: ({ color }) => (
    <CutOut id="standing-info" d="M12 11.4v5M12 7.5h.01" color={color} width={2.6} />
  ),
  off: ({ color }) => <Line d="M6.5 6.5l11 11M17.5 6.5l-11 11" color={color} width={2.8} />,
  right: ({ color }) => <Line d="m9.5 6 6 6-6 6" color={color} width={2.6} />,
} satisfies Record<string, (props: { color: string }) => ReactNode>;

export type StandingIconName = keyof typeof shapes;

export function StandingIcon({
  name,
  color,
  size,
}: {
  name: StandingIconName;
  color: string;
  size: number;
}) {
  const Shape = shapes[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Shape color={color} />
    </Svg>
  );
}

interface LineProps {
  d: string;
  color: string;
  width: number;
}

function Line({ d, color, width }: LineProps) {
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

/** A filled circle with a line cut out of it, so whatever is behind the icon shows through. */
function CutOut({ id, d, color, width }: LineProps & { id: string }) {
  return (
    <>
      <Defs>
        <Mask id={id} maskUnits="userSpaceOnUse" width={24} height={24}>
          <Path d="M0 0h24v24H0z" fill="white" />
          <Line d={d} color="black" width={width} />
        </Mask>
      </Defs>
      <G mask={`url(#${id})`}>
        <Path d="M2.2 12a9.8 9.8 0 1 0 19.6 0a9.8 9.8 0 1 0-19.6 0z" fill={color} />
      </G>
    </>
  );
}

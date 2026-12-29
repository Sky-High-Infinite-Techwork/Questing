// The icons on Home, drawn from the Phase 1 design.
import type { ReactNode } from "react";
import Svg, { Defs, G, Mask, Path } from "react-native-svg";

const SHIELD =
  "M12.7 1.9c-.4-.2-.9-.2-1.4 0L4.6 4.4c-.8.3-1.3 1-1.3 1.8v5.6c0 5 3.8 8.7 8.1 10.4.4.1.8.1 1.2 0 4.3-1.7 8.1-5.4 8.1-10.4V6.2c0-.8-.5-1.5-1.3-1.8z";

const shapes = {
  check: ({ color }) => <Line d="M19.5 6.8 9.8 16.8 4.8 11.9" color={color} width={3} />,
  map: ({ color }) => (
    <>
      <Path d="M8.6 3.3 3 5.4c-.6.2-1 .8-1 1.4v12.6c0 1 1 1.7 2 1.4l4.6-1.7z" fill={color} />
      <Path d="M8.6 3.3l6.8 2.5v15l-6.8-2.5z" fill={color} opacity={0.42} />
      <Path d="M15.4 5.8 20 3.9c1-.4 2 .3 2 1.4v12c0 .6-.4 1.2-1 1.4l-5.6 2.1z" fill={color} />
    </>
  ),
  noSignal: ({ color }) => (
    <>
      <Line
        d="M4.5 12.8a11 11 0 0 1 4-2.4M12.3 9.5a11 11 0 0 1 7.2 3.3M1.8 9a15 15 0 0 1 4-2.7M10 5a15 15 0 0 1 12.2 4M8.3 16.5a5.5 5.5 0 0 1 7.4 0"
        color={color}
        width={2.4}
        opacity={0.5}
      />
      <Path d="M10.3 20a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z" fill={color} />
      <Line d="M3.5 3l17 17.5" color={color} width={2.6} />
    </>
  ),
  plus: ({ color }) => <Line d="M12 5v14M5 12h14" color={color} width={2.8} />,
  right: ({ color }) => <Line d="m9.5 6 6 6-6 6" color={color} width={2.6} />,
  shield: ({ color }) => (
    <>
      <Path d={SHIELD} fill={color} opacity={0.42} />
      <Path
        d="M12 1.7c-.2 0-.5.1-.7.2L4.6 4.4c-.8.3-1.3 1-1.3 1.8v5.6c0 5 3.8 8.7 8.1 10.4.2.1.4.1.6.1z"
        fill={color}
      />
    </>
  ),
  shieldCheck: ({ color }) => (
    <CutOut id="shieldCheck" d="M8.3 12l2.6 2.6 4.9-5" width={2.3}>
      <Path d={SHIELD} fill={color} />
    </CutOut>
  ),
  updating: ({ color }) => (
    <>
      <Line d="M20 11a8 8 0 0 0-14.3-4.5L4 8.3M4 3.7v4.6h4.6" color={color} width={2.6} />
      <Line
        d="M4 13a8 8 0 0 0 14.3 4.5L20 15.7M20 20.3v-4.6h-4.6"
        color={color}
        width={2.6}
        opacity={0.6}
      />
    </>
  ),
  warning: ({ color }) => (
    <CutOut id="warning" d="M12 8.6v4.6M12 17h.01" width={2.6}>
      <Path
        d="M9.8 3.6a2.6 2.6 0 0 1 4.4 0l7.9 13.5a2.6 2.6 0 0 1-2.2 3.9H4.1a2.6 2.6 0 0 1-2.2-3.9z"
        fill={color}
      />
    </CutOut>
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

interface CutOutProps {
  id: string;
  d: string;
  width: number;
  children: ReactNode;
}

/** Cuts a line out of a shape, so whatever is behind the icon shows through. */
function CutOut({ id, d, width, children }: CutOutProps) {
  return (
    <>
      <Defs>
        <Mask id={id} maskUnits="userSpaceOnUse" width={24} height={24}>
          <Path d="M0 0h24v24H0z" fill="white" />
          <Line d={d} color="black" width={width} />
        </Mask>
      </Defs>
      <G mask={`url(#${id})`}>{children}</G>
    </>
  );
}

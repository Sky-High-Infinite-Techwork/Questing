// The icons the shared parts use, drawn from the Phase 1 design.
import type { ReactNode } from "react";
import Svg, { Defs, G, Mask, Path } from "react-native-svg";

const shapes = {
  back: ({ color }) => <Line d="M14.5 18l-6-6 6-6" color={color} width={2.6} />,
  bang: ({ color }) => <Line d="M12 5.5v8M12 18.5h.01" color={color} width={3.2} />,
  check: ({ color }) => <Line d="M19.5 6.8 9.8 16.8 4.8 11.9" color={color} width={3} />,
  clock: ({ color }) => (
    <CutOut id="ui-clock" d="M12 6.8V12l3.4 2.2" width={2.3}>
      <Path d="M2.2 12a9.8 9.8 0 1 0 19.6 0a9.8 9.8 0 1 0-19.6 0z" fill={color} />
    </CutOut>
  ),
  lock: ({ color }) => (
    <>
      <Line d="M7.8 11V7.6a4.2 4.2 0 0 1 8.4 0V11" color={color} width={2.4} opacity={0.42} />
      <CutOut id="ui-lock" d="M12 14.4v2.6" width={2.6}>
        <Path
          d="M7.5 10h9a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-5.5a3 3 0 0 1 3-3z"
          fill={color}
        />
      </CutOut>
    </>
  ),
  no: ({ color }) => <Line d="M6.5 6.5l11 11M17.5 6.5l-11 11" color={color} width={2.8} />,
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
  pen: ({ color }) => (
    <>
      <Path
        d="M13.8 5.6l4.6 4.6L8.6 20c-.3.3-.7.5-1.1.6l-3.9.8c-.6.1-1.1-.4-1-1l.8-3.9c.1-.4.3-.8.6-1.1z"
        fill={color}
      />
      <Path
        d="M15.2 4.2l1.4-1.4a2.2 2.2 0 0 1 3.1 0l1.5 1.5a2.2 2.2 0 0 1 0 3.1l-1.4 1.4z"
        fill={color}
        opacity={0.55}
      />
    </>
  ),
  right: ({ color }) => <Line d="m9.5 6 6 6-6 6" color={color} width={2.6} />,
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
  info: ({ color }) => (
    <CutOut id="ui-info" d="M12 11.4v5M12 7.5h.01" width={2.6}>
      <Path d="M2.2 12a9.8 9.8 0 1 0 19.6 0a9.8 9.8 0 1 0 -19.6 0z" fill={color} />
    </CutOut>
  ),
  warning: ({ color }) => (
    <CutOut id="ui-warning" d="M12 8.6v4.6M12 17h.01" width={2.6}>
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

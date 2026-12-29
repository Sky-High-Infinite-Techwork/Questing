// The icons on quest details, drawn from the Phase 1 design.
import type { ReactNode } from "react";
import Svg, { Defs, G, Mask, Path } from "react-native-svg";

const shapes = {
  back: ({ color }) => <Line d="M14.5 18l-6-6 6-6" color={color} width={2.6} />,
  camera: ({ color }) => (
    <CutOut id="quest-camera" d="M12 9.2a3.9 3.9 0 1 0 0 7.8 3.9 3.9 0 0 0 0-7.8z" width={1.9}>
      <Path
        d="M8.7 3.8h6.6c.6 0 1.1.3 1.4.8l1 1.7h1.8a2.5 2.5 0 0 1 2.5 2.5v9.2a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 18V8.8a2.5 2.5 0 0 1 2.5-2.5h1.8l1-1.7c.3-.5.8-.8 1.4-.8z"
        fill={color}
      />
    </CutOut>
  ),
  check: ({ color }) => <Line d="M19.5 6.8 9.8 16.8 4.8 11.9" color={color} width={3} />,
  clock: ({ color }) => (
    <CutOut id="quest-clock" d="M12 6.8V12l3.4 2.2" width={2.3}>
      <Path d="M2.2 12a9.8 9.8 0 1 0 19.6 0a9.8 9.8 0 1 0-19.6 0z" fill={color} />
    </CutOut>
  ),
  heart: ({ color }) => (
    <Path
      d="M12 21.2c-.4 0-.7-.1-1-.3C5.6 17.2 2 13.6 2 9.3 2 6 4.5 3.6 7.5 3.6c1.8 0 3.4.9 4.5 2.3 1.1-1.4 2.7-2.3 4.5-2.3C19.5 3.6 22 6 22 9.3c0 4.3-3.6 7.9-9 11.6-.3.2-.6.3-1 .3z"
      fill={color}
    />
  ),
  lock: ({ color }) => (
    <>
      <Line d="M7.8 11V7.6a4.2 4.2 0 0 1 8.4 0V11" color={color} width={2.4} opacity={0.42} />
      <CutOut id="quest-lock" d="M12 14.4v2.6" width={2.6}>
        <Path
          d="M7.5 10h9a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-5.5a3 3 0 0 1 3-3z"
          fill={color}
        />
      </CutOut>
    </>
  ),
  pin: ({ color }) => (
    <>
      <Path
        d="M5 21.2c0-.9 1.7-1.7 4.2-2 .8.8 1.6 1.4 2.1 1.7.4.3 1 .3 1.4 0 .5-.3 1.3-.9 2.1-1.7 2.5.3 4.2 1.1 4.2 2 0 1.2-3.1 2-7 2s-7-.8-7-2z"
        fill={color}
        opacity={0.42}
      />
      <Path
        d="M12 1.8c-4.4 0-7.8 3.4-7.8 7.6 0 5 5.4 9.6 7 10.9.5.4 1.1.4 1.6 0 1.6-1.3 7-5.9 7-10.9 0-4.2-3.4-7.6-7.8-7.6zM9.1 9.4a2.9 2.9 0 1 0 5.8 0a2.9 2.9 0 1 0-5.8 0z"
        fill={color}
        fillRule="evenodd"
      />
    </>
  ),
  timer: ({ color }) => (
    <>
      <Path d="M9 1.5h6v2.7H9zM18.3 4.7l2.1 2.1-1.7 1.7-2.1-2.1z" fill={color} opacity={0.55} />
      <CutOut id="quest-timer" d="M12 9v4.5" width={2.4}>
        <Path d="M3.1 13.4a8.9 8.9 0 1 0 17.8 0a8.9 8.9 0 1 0-17.8 0z" fill={color} />
      </CutOut>
    </>
  ),
  tools: ({ color }) => (
    <Path
      d="M20.9 6.2c.4-.4 1.1-.2 1.2.4.5 2-.1 4.1-1.6 5.6-1.5 1.5-3.6 2-5.5 1.6l-6.7 6.8a2.9 2.9 0 0 1-4.1-4.1l6.8-6.7c-.5-1.9.1-4 1.6-5.5C14.1 2.8 16.2 2.2 18.2 2.7c.6.1.8.8.4 1.2l-2.7 2.7.5 2 2 .5z"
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

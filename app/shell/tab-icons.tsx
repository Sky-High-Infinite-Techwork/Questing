// The four tab icons, drawn from the Phase 1 design. A mask cuts the holes, so whatever is behind
// the icon shows through them.
import type { ReactNode } from "react";
import Svg, { Defs, G, Mask, Path } from "react-native-svg";

import type { TabName } from "./routes";

interface IconProps {
  color: string;
}

const icons: Record<TabName, (props: IconProps) => ReactNode> = {
  Home: ({ color }) => (
    <>
      <Path d="M16.5 3h3v5l-3-2.7z" fill={color} opacity={0.55} />
      <CutOut id="home" hole={<Path d="M9 22v-5.5a3 3 0 0 1 6 0V22z" fill="black" />}>
        <Path
          d="M10.7 2.9a2 2 0 0 1 2.6 0l8 6.7c.4.4.7.9.7 1.5V19a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-7.9c0-.6.3-1.1.7-1.5z"
          fill={color}
        />
      </CutOut>
    </>
  ),
  Map: ({ color }) => (
    <>
      <CutOut
        id="map"
        hole={<Path d="M9.1 9.4a2.9 2.9 0 1 0 5.8 0a2.9 2.9 0 1 0-5.8 0z" fill="black" />}
      >
        <Path
          d="M12 1.8c-4.4 0-7.8 3.4-7.8 7.6 0 5 5.4 9.6 7 10.9.5.4 1.1.4 1.6 0 1.6-1.3 7-5.9 7-10.9 0-4.2-3.4-7.6-7.8-7.6z"
          fill={color}
        />
      </CutOut>
      <Path
        d="M5 21.2c0-.9 1.7-1.7 4.2-2 .8.8 1.6 1.4 2.1 1.7.4.3 1 .3 1.4 0 .5-.3 1.3-.9 2.1-1.7 2.5.3 4.2 1.1 4.2 2 0 1.2-3.1 2-7 2s-7-.8-7-2z"
        fill={color}
        opacity={0.42}
      />
    </>
  ),
  Quests: ({ color }) => (
    <>
      <CutOut
        id="quests"
        hole={
          <Path
            d="M2 13h7.5M14.5 13H22"
            stroke="black"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        }
      >
        <Path
          d="M2 9.5A3 3 0 0 1 5 6.5h14a3 3 0 0 1 3 3V18a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z"
          fill={color}
        />
      </CutOut>
      <Path
        d="M11.3 11.3h1.4a1 1 0 0 1 1 1v1.6a1 1 0 0 1-1 1h-1.4a1 1 0 0 1-1-1v-1.6a1 1 0 0 1 1-1z"
        fill={color}
      />
      <Path
        d="M8.5 6V5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1"
        fill="none"
        stroke={color}
        strokeWidth={2.3}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.6}
      />
    </>
  ),
  Profile: ({ color }) => (
    <>
      <Path d="M7.2 7.2a4.8 4.8 0 1 0 9.6 0a4.8 4.8 0 1 0-9.6 0z" fill={color} />
      <Path
        d="M12 13.7c-4.7 0-8.3 2.7-9.2 6.3-.3 1.1.6 2 1.7 2h15c1.1 0 2-.9 1.7-2-.9-3.6-4.5-6.3-9.2-6.3z"
        fill={color}
        opacity={0.55}
      />
    </>
  ),
};

function CutOut({ id, hole, children }: { id: string; hole: ReactNode; children: ReactNode }) {
  return (
    <>
      <Defs>
        <Mask id={id} maskUnits="userSpaceOnUse" width={24} height={24}>
          <Path d="M0 0h24v24H0z" fill="white" />
          {hole}
        </Mask>
      </Defs>
      <G mask={`url(#${id})`}>{children}</G>
    </>
  );
}

interface TabIconProps {
  name: TabName;
  color: string;
  size?: number;
}

export function TabIcon({ name, color, size = 25 }: TabIconProps) {
  const Icon = icons[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Icon color={color} />
    </Svg>
  );
}

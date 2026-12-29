// The icons on Quests that the shared parts don't have, drawn from the Phase 1 design.
import Svg, { Path } from "react-native-svg";

const shapes = {
  plus: { d: "M12 5v14M5 12h14", width: 2.8 },
} as const;

interface Props {
  name: keyof typeof shapes;
  color: string;
  size: number;
}

export function QuestsIcon({ name, color, size }: Props) {
  const { d, width } = shapes[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

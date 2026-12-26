// The solid pictures on the onboarding screens, drawn from the Phase 1 design.
import Svg, { Defs, G, Mask, Path } from "react-native-svg";

interface Shape {
  d: string;
  /** Draws a line this wide instead of filling the shape. */
  line?: number;
  opacity?: number;
}

interface Drawing {
  shapes: Shape[];
  /** Lines cut out of the shapes, so whatever is behind shows through. */
  cut?: { d: string; line: number };
}

const drawings = {
  alert: {
    shapes: [{ d: "M2.2 12a9.8 9.8 0 1 0 19.6 0a9.8 9.8 0 1 0-19.6 0z" }],
    cut: { d: "M12 7.2v5.4M12 16.5h.01", line: 2.6 },
  },
  bell: {
    shapes: [
      {
        d: "M12 1.8a7 7 0 0 0-7 7c0 3.3-.8 5.2-1.9 6.6-.7 1-.1 2.4 1.1 2.4h15.6c1.2 0 1.8-1.4 1.1-2.4C19.8 14 19 12.1 19 8.8a7 7 0 0 0-7-7z",
      },
      { d: "M8.8 19.4h6.4a3.3 3.3 0 0 1-6.4 0z", opacity: 0.55 },
    ],
  },
  card: {
    shapes: [{ d: "M5 4.5h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3z" }],
    cut: { d: "M2 9.7h20M6 15.2h3.6", line: 2 },
  },
  cart: {
    shapes: [
      {
        d: "M3 9.5h18c.9 0 1.5.8 1.3 1.6l-2 9A2.3 2.3 0 0 1 18 22H6a2.3 2.3 0 0 1-2.3-1.9l-2-9C1.5 10.3 2.1 9.5 3 9.5z",
      },
      { d: "M6.5 9l3-6M17.5 9l-3-6", line: 2.4, opacity: 0.55 },
    ],
    cut: { d: "M8.5 13.5v4.5M12 13.5v4.5M15.5 13.5v4.5", line: 1.9 },
  },
  clock: {
    shapes: [{ d: "M2.2 12a9.8 9.8 0 1 0 19.6 0a9.8 9.8 0 1 0-19.6 0z" }],
    cut: { d: "M12 6.8V12l3.4 2.2", line: 2.3 },
  },
  fence: {
    shapes: [
      { d: "M2 9.5h20v3H2zM2 15.5h20v3H2z", opacity: 0.5 },
      { d: "M4 22V6.8L6.3 3l2.3 3.8V22zM15.4 22V6.8L17.7 3 20 6.8V22z" },
    ],
  },
  hay: {
    shapes: [
      { d: "M11 3h5.5C20 3 22 7 22 11.5S20 20 16.5 20H11z", opacity: 0.5 },
      { d: "M2 11.5a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0z" },
      { d: "M2 21h20v1.8H2z", opacity: 0.5 },
    ],
    cut: {
      d: "M10.5 6.4a5.1 5.1 0 1 1-5 4.2M10.5 9.5a2 2 0 1 1-1.9 1.5",
      line: 1.7,
    },
  },
  heart: {
    shapes: [
      {
        d: "M12 14.3c-.3 0-.6-.1-.9-.3-3.4-2.3-5.6-4.5-5.6-7.1 0-2.1 1.6-3.7 3.5-3.7 1.2 0 2.3.6 3 1.5.7-.9 1.8-1.5 3-1.5 1.9 0 3.5 1.6 3.5 3.7 0 2.6-2.2 4.8-5.6 7.1-.3.2-.6.3-.9.3z",
      },
      {
        d: "M2 14.3h3.6c1 0 1.9.3 2.7.9l1 .8h3.9a1.7 1.7 0 0 1 0 3.4H10h4.1l5-2.6c1-.5 2.2-.1 2.7.8.4.8.1 1.7-.6 2.2l-5.4 3c-.6.3-1.2.5-1.9.5H2z",
        opacity: 0.5,
      },
    ],
  },
  house: {
    shapes: [
      {
        d: "M4.5 11.5 12 5l7.5 6.5V19a2.5 2.5 0 0 1-2.5 2.5h-2.5v-6h-5v6H7A2.5 2.5 0 0 1 4.5 19z",
        opacity: 0.5,
      },
      { d: "M2.5 11.8 11 4.3a1.5 1.5 0 0 1 2 0l8.5 7.5", line: 2.7 },
    ],
  },
  leaf: {
    shapes: [
      {
        d: "M20.3 2.5c.7 0 1.2.5 1.2 1.2.2 9.8-5 16.3-13.2 16.3-1.2 0-2.3-.1-3.3-.4C3.3 8.5 10.3 2.5 20.3 2.5z",
      },
      { d: "M3 21.7l2-2.2", line: 2.4 },
    ],
    cut: { d: "M5 19.5 14.5 10", line: 1.9 },
  },
  paint: {
    shapes: [
      { d: "M5 2.5h11a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z" },
      {
        d: "M18 6h1.5A1.5 1.5 0 0 1 21 7.5v3a1.5 1.5 0 0 1-1.5 1.5H13a1.5 1.5 0 0 0-1.5 1.5V15",
        line: 2.1,
        opacity: 0.6,
      },
      {
        d: "M10.9 14.8h1.2a1.6 1.6 0 0 1 1.6 1.6v4.3a1.6 1.6 0 0 1-1.6 1.6h-1.2a1.6 1.6 0 0 1-1.6-1.6v-4.3a1.6 1.6 0 0 1 1.6-1.6z",
      },
    ],
  },
  paw: {
    shapes: [
      {
        d: "M12 11.6c-2.9 0-6.3 3.5-6.3 6.5 0 1.9 1.3 3 3 3 1.3 0 2-.5 3.3-.5s2 .5 3.3.5c1.7 0 3-1.1 3-3 0-3-3.4-6.5-6.3-6.5z",
      },
      {
        d: "M8.7 3.2c1.3 0 2.3 1.5 2.3 3.4S10 10 8.7 10 6.4 8.5 6.4 6.6s1-3.4 2.3-3.4zM15.3 3.2c1.3 0 2.3 1.5 2.3 3.4S16.6 10 15.3 10 13 8.5 13 6.6s1-3.4 2.3-3.4zM3.9 8.7c1.2 0 2.2 1.3 2.2 2.9s-1 2.9-2.2 2.9-2.2-1.3-2.2-2.9 1-2.9 2.2-2.9zM20.1 8.7c1.2 0 2.2 1.3 2.2 2.9s-1 2.9-2.2 2.9-2.2-1.3-2.2-2.9 1-2.9 2.2-2.9z",
        opacity: 0.65,
      },
    ],
  },
  phone: {
    shapes: [
      {
        d: "M8.7 1.5h6.6a3.2 3.2 0 0 1 3.2 3.2v14.6a3.2 3.2 0 0 1-3.2 3.2H8.7a3.2 3.2 0 0 1-3.2-3.2V4.7a3.2 3.2 0 0 1 3.2-3.2z",
      },
    ],
    cut: { d: "M10.7 19h2.6", line: 1.9 },
  },
  snow: {
    shapes: [
      { d: "M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2 3.8 16.8", line: 2.3 },
      {
        d: "M9 3.6l3 2.6 3-2.6M9 20.4l3-2.6 3 2.6M3 10.9l3.9-1.2-.9-4M21 13.1l-3.9 1.2.9 4M21 10.9l-3.9-1.2.9-4M3 13.1l3.9 1.2-.9 4",
        line: 1.8,
        opacity: 0.6,
      },
    ],
  },
  toolbox: {
    shapes: [
      { d: "M2 9.5A3 3 0 0 1 5 6.5h14a3 3 0 0 1 3 3V18a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" },
      { d: "M8.5 6V5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1", line: 2.3, opacity: 0.6 },
    ],
    cut: { d: "M2 13h7.5M14.5 13H22", line: 1.8 },
  },
  tools: {
    shapes: [
      {
        d: "M20.9 6.2c.4-.4 1.1-.2 1.2.4.5 2-.1 4.1-1.6 5.6-1.5 1.5-3.6 2-5.5 1.6l-6.7 6.8a2.9 2.9 0 0 1-4.1-4.1l6.8-6.7c-.5-1.9.1-4 1.6-5.5C14.1 2.8 16.2 2.2 18.2 2.7c.6.1.8.8.4 1.2l-2.7 2.7.5 2 2 .5z",
      },
    ],
  },
  wood: {
    shapes: [
      {
        d: "M2 16.3a4.9 4.9 0 1 0 9.8 0a4.9 4.9 0 1 0-9.8 0zM12.2 16.3a4.9 4.9 0 1 0 9.8 0a4.9 4.9 0 1 0-9.8 0zM7.1 7.3a4.9 4.9 0 1 0 9.8 0a4.9 4.9 0 1 0-9.8 0z",
      },
    ],
    cut: {
      d: "M6.9 14.7a1.6 1.6 0 1 1-1.6 1.6M17.1 14.7a1.6 1.6 0 1 1-1.6 1.6M12 5.7a1.6 1.6 0 1 1-1.6 1.6",
      line: 1.5,
    },
  },
} satisfies Record<string, Drawing>;

export type PictureName = keyof typeof drawings;

export function Picture({ name, color, size }: { name: PictureName; color: string; size: number }) {
  const { shapes, cut }: Drawing = drawings[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {cut && (
        <Defs>
          <Mask id={name} maskUnits="userSpaceOnUse" width={24} height={24}>
            <Path d="M0 0h24v24H0z" fill="white" />
            <Path d={cut.d} fill="none" stroke="black" strokeWidth={cut.line} {...round} />
          </Mask>
        </Defs>
      )}
      <G {...(cut && { mask: `url(#${name})` })}>
        {shapes.map(({ d, line, opacity = 1 }) =>
          line === undefined ? (
            <Path key={d} d={d} fill={color} opacity={opacity} />
          ) : (
            <Path
              key={d}
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={line}
              opacity={opacity}
              {...round}
            />
          ),
        )}
      </G>
    </Svg>
  );
}

const round = { strokeLinecap: "round", strokeLinejoin: "round" } as const;

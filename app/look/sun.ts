// Where the sun and the full moon stand over Star Valley, Wyoming, at any moment.
const LATITUDE = 42.7;
const LONGITUDE = -110.9;

const DEGREE = Math.PI / 180;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The sun's edge shows, bent by the air, while its middle is still this far below the horizon. */
const RISE_HEIGHT = -0.83;

/** A place on the arc across the sky, looking south. */
export interface ArcPoint {
  /** Degrees left (east, below zero) or right (west) of the middle. */
  side: number;
  /** 0 at the horizon, 1 at the top of the arc. Below zero once it has set. */
  climb: number;
  /** How high the top of the arc is that day, in degrees. */
  top: number;
}

export interface Sky {
  /** The sun's height above the horizon, in degrees. */
  sunHeight: number;
  isAfternoon: boolean;
  sunrise: Date;
  sunset: Date;
  sun: ArcPoint;
  /** The full moon runs opposite the sun: up at night, high in winter and low in summer. */
  moon: ArcPoint;
}

export function skyAt(now: Date): Sky {
  // Sun time is worked out from UTC, so the phone's time zone and daylight saving do not matter.
  const sunTime = now.getTime() + (LONGITUDE / 15) * HOUR;
  const hoursFromNoon = (((sunTime % DAY) + DAY) % DAY) / HOUR - 12;
  const noon = new Date(now.getTime() - hoursFromNoon * HOUR);
  const tilt = sunTilt(now);
  const halfDay = halfDayHours(tilt);
  const sunHeight = heightAt(tilt, hoursFromNoon);
  return {
    sunHeight,
    isAfternoon: hoursFromNoon > 0,
    sunrise: new Date(noon.getTime() - halfDay * HOUR),
    sunset: new Date(noon.getTime() + halfDay * HOUR),
    sun: arcPoint(tilt, hoursFromNoon, sunHeight),
    moon: arcPoint(-tilt, hoursFromNoon + (hoursFromNoon > 0 ? -12 : 12), -sunHeight),
  };
}

/** How far north of the equator the sun stands, in degrees. */
function sunTilt(now: Date): number {
  const dayOfYear = (now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / DAY;
  return -23.44 * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365.25);
}

function heightAt(tilt: number, hoursFromNoon: number): number {
  const [lat, dec] = [LATITUDE * DEGREE, tilt * DEGREE];
  const turn = hoursFromNoon * 15 * DEGREE;
  return (
    Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(turn)) /
    DEGREE
  );
}

function halfDayHours(tilt: number): number {
  const [lat, dec] = [LATITUDE * DEGREE, tilt * DEGREE];
  const turn = Math.acos(
    (Math.sin(RISE_HEIGHT * DEGREE) - Math.sin(lat) * Math.sin(dec)) /
      (Math.cos(lat) * Math.cos(dec)),
  );
  return turn / DEGREE / 15;
}

function arcPoint(tilt: number, hoursFromTop: number, height: number): ArcPoint {
  const halfDay = halfDayHours(tilt);
  const share = Math.max(-1, Math.min(1, hoursFromTop / halfDay));
  // How far from due south it comes up and goes down.
  const widest = 180 - Math.acos(Math.sin(tilt * DEGREE) / Math.cos(LATITUDE * DEGREE)) / DEGREE;
  return {
    side: widest * Math.sin((share * Math.PI) / 2),
    climb:
      Math.abs(hoursFromTop) < halfDay
        ? Math.cos((share * Math.PI) / 2)
        : Math.min(0, Math.sin(height * DEGREE)) * 2.4,
    top: 90 - LATITUDE + tilt,
  };
}

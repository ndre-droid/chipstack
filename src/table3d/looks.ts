/**
 * What the table is made of, per style of the app.
 *
 * The three styles are three rooms: a card table in green baize, a casino, and something a
 * spaceship would have. Only colours and a few surface numbers live here, the shapes are
 * the same table every time (parts.ts).
 */
export type LookId = 'felt' | 'felt-light' | 'casino' | 'scifi' | 'pokernacht' | 'playful';

export interface Look {
  /** the cloth, and how much of its suits pattern shows */
  felt: string;
  pattern: number;
  /** lines and numbers printed on it */
  print: string;
  printSoft: string;
  /** the padded rail */
  rail: string;
  railRough: number;
  railShine: number;
  /** the stitching along it */
  stitch: string;
  /** the metal between the cloth and the rail; `glow` > 0 lights up by itself */
  trim: string;
  trimGlow: number;
  wood: string;
  /** a player's token and the ring round it */
  token: string;
  ring: string;
  ringLeader: string;
  /** the lamp above the table */
  lamp: string;
  lampPower: number;
  /** light that comes from everywhere */
  room: string;
  roomPower: number;
  /** under the table: light on a dark floor, a shadow on a pale one */
  floor: string;
  floorAlpha: number;
  exposure: number;
  /** CSS font of the numbers on the felt */
  font: string;
  fontSoft: string;
}

const FELT: Look = {
  felt: '#1f7a52',
  pattern: 0.055,
  print: '#efc35a',
  printSoft: '#e9e2cf',
  rail: '#3b2013',
  railRough: 0.46,
  railShine: 0.5,
  stitch: '#c79a45',
  trim: '#e0ae44',
  trimGlow: 0,
  wood: '#3a2415',
  token: '#16231e',
  ring: '#8d7645',
  ringLeader: '#f4c557',
  lamp: '#fff0d6',
  lampPower: 1,
  room: '#bcd3c8',
  roomPower: 0.5,
  floor: '#1c3d30',
  floorAlpha: 0.55,
  exposure: 1,
  font: "700 {s}px 'Barlow Condensed', 'Oswald', sans-serif",
  fontSoft: "600 {s}px 'Barlow Condensed', 'Oswald', sans-serif",
};

export const LOOKS: Record<LookId, Look> = {
  felt: FELT,
  'felt-light': {
    ...FELT,
    felt: '#2c8c61',
    rail: '#6b4125',
    railRough: 0.5,
    stitch: '#e3c184',
    wood: '#8a5a33',
    token: '#fbf7ec',
    ring: '#b69a5b',
    ringLeader: '#d99a1c',
    floor: '#2a2114',
    floorAlpha: 0.34,
    roomPower: 0.75,
    exposure: 1.06,
  },
  casino: {
    ...FELT,
    felt: '#1a6038',
    pattern: 0.075,
    print: '#e6cd92',
    printSoft: '#f1e9d4',
    rail: '#4a1f16',
    railRough: 0.38,
    railShine: 0.7,
    stitch: '#d4b26a',
    trim: '#d9b46a',
    wood: '#4b2a17',
    token: '#0f2a1b',
    ring: '#a88b4e',
    ringLeader: '#f0d38c',
    floor: '#20452f',
    font: "700 {s}px 'Playfair Display', Georgia, serif",
    fontSoft: "600 {s}px 'Playfair Display', Georgia, serif",
  },
  // the big screen's two other looks (the phone does not have them)
  pokernacht: {
    ...FELT,
    felt: '#7a1c35',
    pattern: 0.06,
    print: '#f0b62f',
    printSoft: '#fdf6e6',
    rail: '#2a130c',
    stitch: '#d9a03a',
    trim: '#f0b62f',
    wood: '#35170d',
    floor: '#4a1322',
  },
  playful: {
    ...FELT,
    felt: '#2f9a68',
    pattern: 0.08,
    print: '#fff3d2',
    printSoft: '#fffaf0',
    rail: '#b5310f',
    railRough: 0.4,
    railShine: 0.8,
    stitch: '#ffe7b5',
    trim: '#ffe0a0',
    wood: '#8b250c',
    floor: '#3d2a14',
    floorAlpha: 0.34,
  },
  scifi: {
    felt: '#08245c',
    pattern: 0,
    print: '#5df0ff',
    printSoft: '#c9dcff',
    rail: '#0c1433',
    railRough: 0.42,
    railShine: 0.6,
    stitch: '#3fe6ff',
    trim: '#3fe6ff',
    trimGlow: 1.5,
    wood: '#0a0f20',
    token: '#0c1530',
    ring: '#3b5fae',
    ringLeader: '#5df0ff',
    lamp: '#dcebff',
    lampPower: 0.9,
    room: '#86a8ff',
    roomPower: 0.55,
    floor: '#123a7a',
    floorAlpha: 0.6,
    exposure: 1,
    font: "700 {s}px 'Orbitron', 'Barlow Condensed', sans-serif",
    fontSoft: "600 {s}px 'Orbitron', 'Barlow Condensed', sans-serif",
  },
};

/** The look for a style of the big screen. */
export function tvLookOf(skin: string): LookId {
  return skin === 'casino' || skin === 'scifi' || skin === 'pokernacht' || skin === 'playful' ? skin : 'felt';
}

/** The look for the app's own settings (App.tsx writes the same two attributes). */
export function lookOf(skin: string | undefined, light: boolean): LookId {
  if (skin === 'scifi') return 'scifi';
  if (skin === 'casino') return 'casino';
  return light ? 'felt-light' : 'felt';
}

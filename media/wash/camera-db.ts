// Compatibility metadata templates, not attestations of real capture hardware.
export interface Lens {
  focal?: number;
  equivalents: number[];
  aperture: number;
  apertures?: number[];
  name?: string;
}
export interface Camera {
  lenses: Lens[];
}
const main: Lens = {
  focal: 6.765,
  equivalents: [24, 28, 35, 48],
  aperture: 1.78,
};
const ultra: Lens = { focal: 2.22, equivalents: [13], aperture: 2.2 };
const dual: Lens = { focal: 5.96, equivalents: [26, 52], aperture: 1.6 };
const pro16 = [
  main,
  ultra,
  { focal: 15.66, equivalents: [120], aperture: 2.8 },
];
const pro17 = [
  main,
  ultra,
  { focal: 16.890625, equivalents: [100, 200], aperture: 2.8 },
];
const pro18 = [
  {
    name: "main",
    equivalents: [24, 28, 35, 48],
    aperture: 1.48,
    apertures: [1.48, 1.8, 2.8, 4],
  },
  { name: "ultra wide", equivalents: [13], aperture: 2.2 },
  { name: "telephoto", equivalents: [100, 200], aperture: 2.8 },
];
const main15 = { name: "main", equivalents: [26, 52], aperture: 1.6 };
const wide15 = [
  { name: "main", equivalents: [24, 28, 35, 48], aperture: 1.78 },
  { name: "ultra wide", equivalents: [13], aperture: 2.2 },
];
export const CAMERAS: Record<string, Camera> = {
  "iPhone 16 Pro": { lenses: pro16 },
  "iPhone 16 Pro Max": { lenses: pro16 },
  "iPhone 16": { lenses: [dual, ultra] },
  "iPhone 16 Plus": { lenses: [dual, ultra] },
  "iPhone 16e": { lenses: [main15] },
  "iPhone 15": {
    lenses: [main15, { focal: 2.22, equivalents: [13], aperture: 2.4 }],
  },
  "iPhone 15 Plus": {
    lenses: [main15, { focal: 2.22, equivalents: [13], aperture: 2.4 }],
  },
  "iPhone 15 Pro": {
    lenses: [
      ...wide15,
      { name: "telephoto", equivalents: [77], aperture: 2.8 },
    ],
  },
  "iPhone 15 Pro Max": {
    lenses: [
      ...wide15,
      { name: "telephoto", equivalents: [120], aperture: 2.8 },
    ],
  },
  "iPhone 17": { lenses: [dual, ultra] },
  "iPhone 17e": { lenses: [main15] },
  "iPhone 17 Pro": { lenses: pro17 },
  "iPhone 17 Pro Max": { lenses: pro17 },
  "iPhone Air": { lenses: [{ ...dual, equivalents: [26, 28, 35, 52] }] },
  "iPhone 18 Pro": { lenses: pro18 },
  "iPhone 18 Pro Max": { lenses: pro18 },
  "iPhone Duo": {
    lenses: [
      { name: "main", equivalents: [26, 28, 35, 52], aperture: 1.6 },
      { name: "ultra wide", equivalents: [13], aperture: 2.2 },
    ],
  },
};
export function sampleCamera(model: string, seed: Buffer) {
  const { lenses } = CAMERAS[model];
  const pick = (offset: number, n: number) =>
    (seed[offset] * 256 + seed[offset + 1]) % n;
  const lens = lenses[pick(0, lenses.length + 1)] ?? lenses[0];
  const ranges = [
    {
      iso: [100, 125, 160, 200],
      shutter: [250, 320, 400, 500, 640, 800, 1000],
    },
    { iso: [100, 125, 160, 200, 250, 320], shutter: [100, 125, 160, 200, 250] },
    {
      iso: [200, 250, 320, 400, 500, 640, 800],
      shutter: [30, 40, 50, 60, 80, 100, 125],
    },
  ];
  const range = ranges[pick(4, 3)],
    focals = lenses.map((l) => l.focal),
    apertures = lenses.flatMap((l) => l.apertures ?? [l.aperture]);
  return {
    lens: `${model} back ${["camera", "dual wide camera", "triple camera"][lenses.length - 1]} ${lens.focal === undefined ? lens.name : lens.focal + "mm"} f/${lens.aperture}`,
    focal: lens.focal,
    equivalent: lens.equivalents[pick(2, lens.equivalents.length)],
    aperture:
      lens.apertures?.[pick(12, lens.apertures.length)] ?? lens.aperture,
    maxAperture: lens.aperture,
    lensInfo: focals.every((v) => v !== undefined)
      ? [
          Math.min(...(focals as number[])),
          Math.max(...(focals as number[])),
          Math.min(...apertures),
          Math.max(...apertures),
        ]
      : undefined,
    iso: range.iso[pick(6, range.iso.length)],
    exposure: 1 / range.shutter[pick(8, range.shutter.length)],
    bias: [-2 / 3, -1 / 3, 0, 1 / 3, 2 / 3][pick(10, 5)],
  };
}

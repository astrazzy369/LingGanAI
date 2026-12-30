export const MAX_BYTES = 40 * 1024 * 1024;
export const MAX_PIXELS = 64_000_000;
export const MAX_PHOTOS = 10000;
export type OutputMode = "folder" | "replace";
export interface WashSettings {
  model: string;
  timeMode: "current" | "original" | "custom";
  capturedAt: string;
  interval: "seconds" | "minutes";
  location: {
    lat: number;
    lng: number;
    address: string;
    crs?: "wgs84" | "gcj02" | "bd09";
  } | null;
  gpsMode?: "preserve" | "clear";
  simulateDetails?: boolean;
  webp: "skip" | "convert";
  clearCredentials: boolean;
}
export interface Photo {
  id: string;
  name: string;
  path: string;
  size: number;
  ext: string;
  revision?: number;
  issue?: string;
}
export type PublicPhoto = Omit<Photo, "path">;
export interface Result {
  id: string;
  name: string;
  status: "success" | "skipped" | "failed";
  output?: string;
  capturedAt?: string;
  converted?: boolean;
  pixelHash?: string;
  message: string;
}
export type State =
  "idle" | "loaded" | "running" | "pausing" | "paused" | "done";
export interface Progress {
  state: State;
  total: number;
  done: number;
  skipped: number;
  failed: number;
  active: number;
  output: string;
  message: string;
  results: Result[];
}
export class SkipPhoto extends Error {}
export const DEFAULT_SETTINGS: WashSettings = {
  model: "",
  timeMode: "current",
  capturedAt: "",
  interval: "seconds",
  location: null,
  webp: "skip",
  clearCredentials: false,
  gpsMode: "preserve",
  simulateDetails: false,
};

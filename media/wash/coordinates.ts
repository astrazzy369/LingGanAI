export type CRS = "wgs84" | "gcj02" | "bd09";
export interface Point {
  lat: number;
  lng: number;
}
const pi = Math.PI;
function gcj(p: Point): Point {
  if (p.lng < 72.004 || p.lng > 137.8347 || p.lat < 0.8293 || p.lat > 55.8271)
    return { ...p };
  const x = p.lng - 105,
    y = p.lat - 35;
  let dy =
    -100 +
    2 * x +
    3 * y +
    0.2 * y * y +
    0.1 * x * y +
    0.2 * Math.sqrt(Math.abs(x));
  let dx =
    300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  const shared =
    ((20 * Math.sin(6 * x * pi) + 20 * Math.sin(2 * x * pi)) * 2) / 3;
  dy +=
    shared +
    ((20 * Math.sin(y * pi) + 40 * Math.sin((y * pi) / 3)) * 2) / 3 +
    ((160 * Math.sin((y * pi) / 12) + 320 * Math.sin((y * pi) / 30)) * 2) / 3;
  dx +=
    shared +
    ((20 * Math.sin(x * pi) + 40 * Math.sin((x * pi) / 3)) * 2) / 3 +
    ((150 * Math.sin((x * pi) / 12) + 300 * Math.sin((x * pi) / 30)) * 2) / 3;
  const rad = (p.lat * pi) / 180,
    ee = 0.006693421622965943,
    a = 6378245,
    magic = 1 - ee * Math.sin(rad) ** 2;
  return {
    lat:
      p.lat + (dy * 180) / (((a * (1 - ee)) / (magic * Math.sqrt(magic))) * pi),
    lng: p.lng + (dx * 180) / ((a / Math.sqrt(magic)) * Math.cos(rad) * pi),
  };
}
export function toWgs84(value: Point, crs: CRS = "wgs84"): Point {
  if (
    !Number.isFinite(value.lat) ||
    !Number.isFinite(value.lng) ||
    Math.abs(value.lat) > 90 ||
    Math.abs(value.lng) > 180
  )
    throw new Error("无效的经纬度");
  if (!["wgs84", "gcj02", "bd09"].includes(crs))
    throw new Error("不支持的坐标系");
  let p = { ...value };
  if (crs === "wgs84") return p;
  if (crs === "bd09") {
    const x = p.lng - 0.0065,
      y = p.lat - 0.006,
      z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin((y * pi * 3000) / 180),
      theta = Math.atan2(y, x) - 0.000003 * Math.cos((x * pi * 3000) / 180);
    p = { lat: z * Math.sin(theta), lng: z * Math.cos(theta) };
  }
  let out = { ...p };
  for (let i = 0; i < 6; i++) {
    const forward = gcj(out);
    out = {
      lat: out.lat - (forward.lat - p.lat),
      lng: out.lng - (forward.lng - p.lng),
    };
  }
  return out;
}

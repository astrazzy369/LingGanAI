import { createHash } from "node:crypto";
import { sampleCamera } from "./camera-db";
import { toWgs84 } from "./coordinates";
import { Tags } from "./exiftool";
import { WashSettings } from "./types";
import { Container } from "./container";
const KEEP = [
  "IFD0:Make",
  "IFD0:Model",
  "IFD0:Orientation",
  "ExifIFD:ColorSpace",
  "ExifIFD:LensMake",
  "ExifIFD:LensModel",
  "ExifIFD:LensInfo",
  "ExifIFD:FocalLength",
  "ExifIFD:FocalLengthIn35mmFormat",
  "ExifIFD:FNumber",
  "ExifIFD:ApertureValue",
  "ExifIFD:MaxApertureValue",
  "ExifIFD:ExposureTime",
  "ExifIFD:ShutterSpeedValue",
  "ExifIFD:ISO",
  "ExifIFD:ExposureCompensation",
  "ExifIFD:ExposureProgram",
  "ExifIFD:MeteringMode",
  "ExifIFD:WhiteBalance",
  "ExifIFD:Flash",
  "ExifIFD:SceneCaptureType",
  "ExifIFD:DigitalZoomRatio",
];
export function buildTags(
  original: Tags,
  s: WashSettings,
  c: Container,
  time: string,
  converted: boolean,
  fileKey = "",
) {
  const tags: Tags = {};
  for (const k of KEEP)
    if (
      original[k] !== undefined &&
      (!s.model || ["IFD0:Orientation", "ExifIFD:ColorSpace"].includes(k))
    )
      tags[k] = original[k];
  // Some exported JPEGs carry 0. Only 1–8 describe valid EXIF transforms.
  const orientation = Number(tags["IFD0:Orientation"]);
  if (tags["IFD0:Orientation"] !== undefined &&
      (!Number.isInteger(orientation) || orientation < 1 || orientation > 8))
    tags["IFD0:Orientation"] = 1;
  if (converted) {
    tags["IFD0:Orientation"] = 1;
    tags["ExifIFD:ColorSpace"] = 1;
  }
  if (s.model) {
    const seed = createHash("sha256")
        .update(c.pixelHash + ":" + fileKey + ":" + s.model)
        .digest(),
      lens = sampleCamera(s.model, seed);
    Object.assign(tags, {
      "IFD0:Make": "Apple",
      "IFD0:Model": s.model,
      "ExifIFD:LensMake": "Apple",
      "ExifIFD:LensModel": lens.lens,
      ...(lens.focal === undefined
        ? {}
        : { "ExifIFD:FocalLength": lens.focal }),
      "ExifIFD:FocalLengthIn35mmFormat": lens.equivalent,
      "ExifIFD:FNumber": lens.aperture,
      "ExifIFD:ExifVersion": "0232",
      "ExifIFD:ImageUniqueID": seed.toString("hex").slice(0, 32),
      ...(lens.lensInfo ? { "ExifIFD:LensInfo": lens.lensInfo.join(" ") } : {}),
      "ExifIFD:ApertureValue": lens.aperture,
      "ExifIFD:MaxApertureValue": lens.maxAperture,
      "ExifIFD:ShutterSpeedValue": lens.exposure,
      "ExifIFD:ExposureCompensation": lens.bias,
      "ExifIFD:SceneCaptureType": 0,
      "ExifIFD:ISO": lens.iso,
      "ExifIFD:ExposureTime": lens.exposure,
      "ExifIFD:ExposureProgram": 2,
      "ExifIFD:MeteringMode": 5,
      "ExifIFD:WhiteBalance": 0,
      "ExifIFD:Flash": 16,
      "ExifIFD:ExifImageWidth": c.width,
      "ExifIFD:ExifImageHeight": c.height,
    });
    if (s.simulateDetails)
      Object.assign(tags, {
        "ExifIFD:DigitalZoomRatio": 1 + seed[5] / 255,
        "ExifIFD:BrightnessValue": (seed[6] - 50) / 30,
        "ExifIFD:SubjectArea": `${Math.round(c.width * (0.4 + seed[7] / 1275))} ${Math.round(c.height * (0.4 + seed[8] / 1275))} ${Math.ceil(c.width / 3)} ${Math.ceil(c.height / 3)}`,
      });
  }
  const prior = original["ExifIFD:DateTimeOriginal"];
  const iso =
    typeof prior === "string"
      ? prior.replace(/^(\d{4}):(\d{2}):(\d{2}) /, "$1-$2-$3T")
      : "";
  const stamp = Date.parse(iso + "Z");
  const valid =
    typeof prior === "string" &&
    /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(prior) &&
    Number.isFinite(stamp) &&
    new Date(stamp).toISOString().slice(0, 19) === iso;
  const keepTime = s.timeMode === "original" && valid;
  const capturedAt = keepTime ? (prior as string) : time;
  for (const key of [
    "ExifIFD:DateTimeOriginal",
    "ExifIFD:CreateDate",
    "IFD0:ModifyDate",
  ])
    tags[key] = capturedAt;
  for (const key of [
    "ExifIFD:OffsetTimeOriginal",
    "ExifIFD:OffsetTimeDigitized",
    "ExifIFD:OffsetTime",
  ]) {
    const priorOffset = original[key] ?? original["ExifIFD:OffsetTimeOriginal"];
    if (!keepTime) tags[key] = "+08:00";
    else if (
      typeof priorOffset === "string" &&
      /^[+-]\d{2}:\d{2}$/.test(priorOffset)
    )
      tags[key] = priorOffset;
  }
  if (s.location) {
    const l = toWgs84(s.location, s.location.crs);
    Object.assign(tags, {
      "GPS:GPSLatitude": Math.abs(l.lat),
      "GPS:GPSLatitudeRef": l.lat < 0 ? "S" : "N",
      "GPS:GPSLongitude": Math.abs(l.lng),
      "GPS:GPSLongitudeRef": l.lng < 0 ? "W" : "E",
      "GPS:GPSMapDatum": "WGS-84",
    });
    if (s.location.address) tags["GPS:GPSAreaInformation"] = s.location.address;
    if (s.simulateDetails) {
      const seed = createHash("sha256")
        .update(c.pixelHash + fileKey)
        .digest();
      Object.assign(tags, {
        "GPS:GPSAltitude": (seed.readUInt16BE(0) % 3000) / 10,
        "GPS:GPSAltitudeRef": 0,
        "GPS:GPSImgDirection": (seed.readUInt16BE(2) % 36000) / 100,
        "GPS:GPSImgDirectionRef": "T",
        "GPS:GPSHPositioningError": (30 + seed[4]) / 10,
      });
    }
  } else if (s.gpsMode === "preserve") {
    const gpsKeys = [
      "GPSVersionID",
      "GPSLatitude",
      "GPSLatitudeRef",
      "GPSLongitude",
      "GPSLongitudeRef",
      "GPSAltitude",
      "GPSAltitudeRef",
      "GPSAreaInformation",
      "GPSMapDatum",
      "GPSImgDirection",
      "GPSImgDirectionRef",
      "GPSHPositioningError",
      "GPSDateStamp",
      "GPSTimeStamp",
      "GPSSatellites",
      "GPSStatus",
      "GPSMeasureMode",
      "GPSDOP",
      "GPSSpeed",
      "GPSSpeedRef",
      "GPSTrack",
      "GPSTrackRef",
      "GPSDestLatitude",
      "GPSDestLatitudeRef",
      "GPSDestLongitude",
      "GPSDestLongitudeRef",
      "GPSDestBearing",
      "GPSDestBearingRef",
      "GPSDestDistance",
      "GPSDestDistanceRef",
      "GPSProcessingMethod",
      "GPSDifferential",
    ];
    for (const key of gpsKeys)
      if (original["GPS:" + key] !== undefined)
        tags["GPS:" + key] = original["GPS:" + key];
  }
  if (
    tags["GPS:GPSLatitude"] !== undefined &&
    tags["GPS:GPSLongitude"] !== undefined
  ) {
    const offset = tags["ExifIFD:OffsetTimeOriginal"];
    if (typeof offset === "string") {
      const stamp = Date.parse(
        capturedAt.replace(/^(\d{4}):(\d{2}):(\d{2}) /, "$1-$2-$3T") + offset,
      );
      if (Number.isFinite(stamp)) {
        const utc = new Date(stamp).toISOString();
        tags["GPS:GPSDateStamp"] = utc.slice(0, 10).replace(/-/g, ":");
        tags["GPS:GPSTimeStamp"] = utc.slice(11, 19);
      }
    }
  }
  return {
    tags,
    capturedAt,
    note:
      s.timeMode === "original" && !valid
        ? "原图无有效拍摄时间，已使用本轮时间计划"
        : "",
  };
}
export function verifyTags(expected: Tags, actual: Tags) {
  for (const [key, want] of Object.entries(expected)) {
    const got = actual[key];
    let ok: boolean;
    if (typeof want === "number")
      ok =
        Number.isFinite(Number(got)) &&
        Math.abs(Number(got) - want) <= (key === "GPS:GPSLatitude" || key === "GPS:GPSLongitude" ? 1e-6 : Math.max(1e-5, Math.abs(want) * 1e-5));
    else if (Array.isArray(want))
      ok =
        Array.isArray(got) &&
        got.length === want.length &&
        got.every((v, i) => Math.abs(v - want[i]) < 1e-5);
    else ok = got === want;
    if (!ok)
      throw new Error(
        `参数校验失败：${key.split(":")[1]}（写入 ${JSON.stringify(want)}，回读 ${JSON.stringify(got)}）`,
      );
  }
  for (const key of Object.keys(actual)) {
    if (
      /^(XMP|IPTC|Photoshop|JUMBF|MakerNotes)(:|-)/i.test(key) ||
      /:(Software|HostComputer|Artist|OwnerName|SerialNumber|LensSerialNumber|BodySerialNumber|Comment|UserComment|ImageDescription|XPTitle|XPComment|XPSubject|XPKeywords|ThumbnailImage|PreviewImage)$/.test(
        key,
      )
    )
      throw new Error(`旧参数未清理：${key}`);
  }
}

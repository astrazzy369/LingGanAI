import { createHash } from "node:crypto";
import { MAX_BYTES, MAX_PIXELS, SkipPhoto } from "./types";
export interface Container {
  kind: "jpeg" | "png" | "webp";
  ext: "jpg" | "png" | "webp";
  pixelHash: string;
  width: number;
  height: number;
  stripped: Buffer;
  credentials: boolean;
}
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export function crc32(b: Buffer) {
  let c = 0xffffffff;
  for (const v of b) {
    c ^= v;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function finish(
  kind: Container["kind"],
  width: number,
  height: number,
  parts: Buffer[],
  fingerprint: Buffer[],
  credentials: boolean,
): Container {
  if (!width || !height || width * height > MAX_PIXELS)
    throw new SkipPhoto("图片尺寸无效或超过 6400 万像素");
  return {
    kind,
    ext: kind === "jpeg" ? "jpg" : kind,
    width,
    height,
    stripped: Buffer.concat(parts),
    pixelHash: hash(Buffer.concat(fingerprint)),
    credentials,
  };
}
export function parseContainer(buf: Buffer): Container {
  if (!buf.length || buf.length > MAX_BYTES)
    throw new SkipPhoto("图片为空或超过 40 MB");
  if (buf.subarray(0, 8).equals(PNG)) return png(buf);
  if (buf[0] === 255 && buf[1] === 216) return jpeg(buf);
  if (
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  )
    return webp(buf);
  throw new SkipPhoto("图片格式不支持或文件已损坏");
}
function jpeg(b: Buffer) {
  const parts = [b.subarray(0, 2)];
  let off = 2,
    width = 0,
    height = 0,
    sawScan = false,
    ended = false,
    credentials = false;
  while (off < b.length) {
    const start = off;
    if (b[off++] !== 255) throw new SkipPhoto("JPEG 标记损坏");
    while (off < b.length && b[off] === 255) off++;
    const code = b[off++];
    if (code === 217) {
      if (b.subarray(off).some((v) => v !== 0 && v !== 255))
        throw new SkipPhoto("JPEG 含附加视频或辅助图像，已保留原图");
      parts.push(b.subarray(start, off));
      ended = true;
      break;
    }
    if (code === 1 || (code >= 208 && code <= 215)) {
      parts.push(b.subarray(start, off));
      continue;
    }
    if (code === 0 || code === 216 || off + 2 > b.length)
      throw new SkipPhoto("JPEG 标记不完整");
    const len = b.readUInt16BE(off),
      end = off + len;
    if (len < 2 || end > b.length) throw new SkipPhoto("JPEG 段长度越界");
    if (code >= 192 && code <= 207 && ![196, 200, 204].includes(code)) {
      if (len < 8) throw new SkipPhoto("JPEG 尺寸段损坏");
      height = b.readUInt16BE(off + 3);
      width = b.readUInt16BE(off + 5);
    }
    if (code === 235) credentials = true; // Unknown APP11 is handled conservatively as well.
    const data = b.subarray(off + 2, end);
    if (code === 226 && data.subarray(0, 4).toString("ascii") === "MPF\0")
      throw new SkipPhoto("JPEG 含 MPF/HDR 辅助图像，暂不支持");
    const keep =
      code >= 224 && code <= 239
        ? (code === 226 &&
            data.subarray(0, 12).toString("ascii") === "ICC_PROFILE\0") ||
          (code === 238 && data.subarray(0, 5).toString("ascii") === "Adobe")
        : code !== 254;
    if (keep) parts.push(b.subarray(start, end));
    off = end;
    if (code === 218) {
      sawScan = true;
      const scanStart = off;
      while (off < b.length) {
        if (b[off] !== 255) {
          off++;
          continue;
        }
        let next = off + 1;
        while (next < b.length && b[next] === 255) next++;
        if (next >= b.length) throw new SkipPhoto("JPEG 扫描数据截断");
        if (b[next] === 0 || (b[next] >= 208 && b[next] <= 215)) {
          off = next + 1;
          continue;
        }
        break;
      }
      parts.push(b.subarray(scanStart, off));
    }
  }
  if (!sawScan || !ended) throw new SkipPhoto("JPEG 缺少扫描数据或结束标记");
  return finish("jpeg", width, height, parts, parts, credentials);
}
function png(b: Buffer) {
  const keep = new Set([
    "IHDR",
    "PLTE",
    "tRNS",
    "IDAT",
    "iCCP",
    "sRGB",
    "gAMA",
    "cHRM",
    "cICP",
    "mDCv",
    "cLLi",
  ]);
  const parts: Buffer[] = [PNG],
    pixels: Buffer[] = [];
  let off = 8,
    width = 0,
    height = 0,
    ended = false,
    idat = false,
    credentials = false;
  while (off + 12 <= b.length) {
    const n = b.readUInt32BE(off);
    if (n > b.length - off - 12) throw new SkipPhoto("PNG 块长度越界");
    const type = b.toString("ascii", off + 4, off + 8),
      end = off + n + 12;
    if (
      !/^[A-Za-z]{4}$/.test(type) ||
      crc32(b.subarray(off + 4, end - 4)) !== b.readUInt32BE(end - 4)
    )
      throw new SkipPhoto("PNG CRC 校验失败");
    if (off === 8 && type !== "IHDR") throw new SkipPhoto("PNG 缺少首部");
    if (type === "acTL") throw new SkipPhoto("动态 PNG 不支持");
    if (type === "caBX") credentials = true;
    if (type === "IHDR") {
      if (n !== 13 || width) throw new SkipPhoto("PNG 尺寸段损坏");
      width = b.readUInt32BE(off + 8);
      height = b.readUInt32BE(off + 12);
    }
    if (type === "IDAT") idat = true;
    if (keep.has(type)) {
      parts.push(b.subarray(off, end));
      pixels.push(b.subarray(off + 4, end - 4));
    } else if (type === "IEND") {
      if (n !== 0) throw new SkipPhoto("PNG 结束块损坏");
      parts.push(b.subarray(off, end));
      ended = true;
      break;
    } else if ((type.charCodeAt(0) & 32) === 0)
      throw new SkipPhoto("PNG 含未知关键块");
    off = end;
  }
  if (!ended || !idat) throw new SkipPhoto("PNG 缺少图像数据或结束块");
  return finish("png", width, height, parts, pixels, credentials);
}
function webp(b: Buffer) {
  if (b.length < 20 || b.readUInt32LE(4) + 8 !== b.length)
    throw new SkipPhoto("WebP RIFF 长度错误");
  const keep = new Set(["VP8 ", "VP8L", "ALPH", "ICCP"]);
  const parts: Buffer[] = [],
    pixels: Buffer[] = [];
  let off = 12,
    width = 0,
    height = 0,
    credentials = false,
    vp8x: Buffer | undefined,
    hasImage = false;
  while (off + 8 <= b.length) {
    const type = b.toString("ascii", off, off + 4),
      n = b.readUInt32LE(off + 4),
      end = off + 8 + n + (n & 1),
      d = off + 8;
    if (end > b.length) throw new SkipPhoto("WebP 块长度越界");
    if (type === "ANIM" || type === "ANMF")
      throw new SkipPhoto("动态 WebP 不支持");
    if (type === "C2PA") credentials = true;
    if (type === "VP8X") {
      if (n !== 10) throw new SkipPhoto("WebP 扩展首部损坏");
      if (b[d] & 2) throw new SkipPhoto("动态 WebP 不支持");
      width = 1 + b.readUIntLE(d + 4, 3);
      height = 1 + b.readUIntLE(d + 7, 3);
      vp8x = Buffer.from(b.subarray(off, end));
      vp8x[8] &= ~(0x08 | 0x04);
    }
    if (type === "VP8 ") {
      if (n < 10 || !b.subarray(d + 3, d + 6).equals(Buffer.from([157, 1, 42])))
        throw new SkipPhoto("WebP VP8 数据损坏");
      if (!width) {
        width = b.readUInt16LE(d + 6) & 16383;
        height = b.readUInt16LE(d + 8) & 16383;
      }
      hasImage = true;
    }
    if (type === "VP8L") {
      if (n < 5 || b[d] !== 47) throw new SkipPhoto("WebP VP8L 数据损坏");
      const v = b.readUInt32LE(d + 1);
      if (!width) {
        width = (v & 16383) + 1;
        height = ((v >>> 14) & 16383) + 1;
      }
      hasImage = true;
    }
    if (keep.has(type)) {
      const chunk = b.subarray(off, end);
      parts.push(chunk);
      pixels.push(chunk);
    }
    off = end;
  }
  if (off !== b.length || !hasImage) throw new SkipPhoto("WebP 缺少图像数据");
  const body = Buffer.concat(vp8x ? [vp8x, ...parts] : parts),
    head = Buffer.from(b.subarray(0, 12));
  head.writeUInt32LE(body.length + 4, 4);
  return finish("webp", width, height, [head, body], pixels, credentials);
}

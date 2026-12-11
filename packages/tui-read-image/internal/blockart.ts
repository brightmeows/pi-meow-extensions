/**
 * ANSI half-block 渲染链：BMP 逐像素解析为 truecolor 文本行（上半像素进前景、
 * 下半像素进背景、▀ 字符承载），是 herdr/ConPTY/nushell 全链路都能透明放行的
 * 形态。解析器与目标尺寸计算借自 pi-imgcat 0.3.6（MIT，GelArria）。
 */

import { getImageDimensions, getCellDimensions } from "@earendil-works/pi-tui";

import { resizeToBmp } from "./imaging.ts";

const MIN_ART_COLS = 40;
const MAX_ART_COLS = 120;
const MAX_ART_ROWS = 40;

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
};

export function extForMime(mimeType: string): string {
  return MIME_EXT[mimeType] ?? "png";
}

interface PixelDims {
  widthPx: number;
  heightPx: number;
}

function terminalColumns(): number {
  return process.stdout.columns ?? 80;
}

function cellSize(): PixelDims {
  const cell = getCellDimensions() as PixelDims | undefined;
  return cell ?? { widthPx: 8, heightPx: 16 };
}

export function halfBlockTarget(dims: PixelDims): { pixelW: number; pixelH: number } {
  const cell = cellSize();
  const ratio = cell.widthPx / cell.heightPx;
  let cols = Math.max(MIN_ART_COLS, Math.min(MAX_ART_COLS, terminalColumns() - 6));
  let rows = Math.round(cols * ratio * (dims.heightPx / dims.widthPx));
  if (rows > MAX_ART_ROWS) {
    cols = Math.max(20, Math.round((cols * MAX_ART_ROWS) / rows));
    rows = MAX_ART_ROWS;
  }
  rows = Math.max(1, rows);
  return { pixelW: cols, pixelH: rows * 2 };
}

export function parseBmpToBlockArt(buf: Buffer): string[] | undefined {
  if (buf.length < 54 || buf.toString("latin1", 0, 2) !== "BM") {
    return undefined;
  }
  const dataOffset = buf.readUInt32LE(10);
  const width = buf.readInt32LE(18);
  const heightRaw = buf.readInt32LE(22);
  if (buf.readUInt16LE(28) !== 24 || width <= 0 || heightRaw === 0) {
    return undefined;
  }
  const bottomUp = heightRaw > 0;
  const height = Math.abs(heightRaw);
  const stride = (width * 3 + 3) & ~3;
  const px = (x: number, y: number) => {
    const row = bottomUp ? height - 1 - y : y;
    const off = dataOffset + row * stride + x * 3;
    return { r: buf[off + 2], g: buf[off + 1], b: buf[off] };
  };
  const lines: string[] = [];
  for (let y = 0; y + 1 < height; y += 2) {
    let line = "";
    for (let x = 0; x < width; x++) {
      const top = px(x, y);
      const bot = px(x, y + 1);
      line += `\x1b[38;2;${top.r};${top.g};${top.b};48;2;${bot.r};${bot.g};${bot.b}m▀`;
    }
    lines.push(`${line}\x1b[0m`);
  }
  return lines;
}

export async function convertToBlockArt(
  bytes: Buffer,
  mimeType: string,
  dataBase64: string,
): Promise<string[] | undefined> {
  if (process.platform !== "win32") {
    return undefined;
  }
  const dims = getImageDimensions(dataBase64, mimeType) as PixelDims | undefined;
  if (!dims || dims.widthPx <= 0 || dims.heightPx <= 0) {
    return undefined;
  }
  const target = halfBlockTarget(dims);
  const { bmp } = await resizeToBmp({
    bytes,
    ext: extForMime(mimeType),
    pixelW: target.pixelW,
    pixelH: target.pixelH,
  });
  return bmp ? parseBmpToBlockArt(bmp) : undefined;
}

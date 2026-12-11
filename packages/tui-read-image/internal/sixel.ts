/**
 * Sixel 渲染链（可选档）：Sixel PowerShell 模块的 ConvertTo-Sixel 出 DCS 序列，
 * 仅 Windows Terminal 直连（不经 herdr）已证实可渲染；herdr 的 sixel 透传未证实，
 * 默认跳过，PI_READ_IMAGE_SIXEL=1 可强开实验。序列补全与行构造借自
 * pi-imgcat 0.3.6（MIT，GelArria；源头 pi-image-tools，MIT，MasuRii）。
 */

import { getImageDimensions, getCellDimensions } from "@earendil-works/pi-tui";

import { resizeToBmp } from "./imaging.ts";
import { extForMime } from "./blockart.ts";

const SIXEL_IMAGE_LINE_MARKER = "\x1b_Gm=0;\x1b\\";
const SIXEL_DCS_PREFIX = "\x1bP";
const STRING_TERMINATOR = "\x1b\\";
const MIN_TARGET_COLS = 40;
const MAX_TARGET_COLS = 120;
const MAX_SIXEL_ROWS = 80;

interface PixelDims {
  widthPx: number;
  heightPx: number;
}

interface SixelDims {
  widthPx: number;
  heightPx: number;
}

export function ensureCompleteSixelSequence(value: string): string {
  let normalized = value.replaceAll(/\r?\n/gu, "").replaceAll(/\s+$/gu, "");
  if (normalized.length === 0) {
    return "";
  }
  if (!normalized.startsWith(SIXEL_DCS_PREFIX)) {
    normalized = `${SIXEL_DCS_PREFIX}${normalized.startsWith("q") ? normalized : `q${normalized}`}`;
  }
  if (!normalized.endsWith(STRING_TERMINATOR)) {
    normalized += STRING_TERMINATOR;
  }
  return normalized;
}

export function buildSixelRenderLines(sequence: string, rows: number): string[] {
  const safeRows = Math.max(1, Math.min(Math.trunc(rows), MAX_SIXEL_ROWS));
  const complete = ensureCompleteSixelSequence(sequence);
  if (complete.length === 0) {
    return [];
  }
  const lines = Array.from({ length: Math.max(0, safeRows - 1) }, () => "");
  const moveUp = safeRows > 1 ? `\x1b[${safeRows - 1}A` : "";
  return [...lines, `${SIXEL_IMAGE_LINE_MARKER}${moveUp}${complete}`];
}

function cellSize(): PixelDims {
  const cell = getCellDimensions() as PixelDims | undefined;
  return cell ?? { widthPx: 8, heightPx: 16 };
}

export function sixelTarget(dims: SixelDims): { pixelW: number; pixelH: number; rows: number } {
  const cell = cellSize();
  const cols = Math.max(
    MIN_TARGET_COLS,
    Math.min(MAX_TARGET_COLS, (process.stdout.columns ?? 80) - 6),
  );
  let pixelW = Math.min(dims.widthPx, cols * Math.max(1, cell.widthPx));
  let pixelH = Math.round((pixelW * dims.heightPx) / dims.widthPx);
  const maxPixelH = MAX_SIXEL_ROWS * cell.heightPx;
  if (pixelH > maxPixelH) {
    pixelH = maxPixelH;
    pixelW = Math.round((pixelH * dims.widthPx) / dims.heightPx);
  }
  pixelH = Math.max(2, pixelH);
  pixelW = Math.max(1, pixelW);
  return {
    pixelW,
    pixelH,
    rows: Math.max(1, Math.min(Math.ceil(pixelH / cell.heightPx), MAX_SIXEL_ROWS)),
  };
}

const SIXEL_TAIL = `
Import-Module Sixel -ErrorAction Stop
$rendered = ConvertTo-Sixel -Path $out -Protocol Sixel -Force
if ([string]::IsNullOrWhiteSpace($rendered)) { throw 'ConvertTo-Sixel returned empty output.' }
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output $rendered
`;

let sixelModuleUsable: boolean | undefined;

export function sixelModuleKnownUsable(): boolean {
  return sixelModuleUsable === true;
}

export async function convertToSixel(
  bytes: Buffer,
  mimeType: string,
  dataBase64: string,
): Promise<{ sequence: string; rows: number } | undefined> {
  if (process.platform !== "win32" || sixelModuleUsable === false) {
    return undefined;
  }
  const dims = getImageDimensions(dataBase64, mimeType) as SixelDims | undefined;
  if (!dims || dims.widthPx <= 0 || dims.heightPx <= 0) {
    return undefined;
  }
  const target = sixelTarget(dims);
  const { stdout, bmp } = await resizeToBmp({
    bytes,
    ext: extForMime(mimeType),
    pixelW: target.pixelW,
    pixelH: target.pixelH,
    tail: SIXEL_TAIL,
  });
  if (!stdout.trim()) {
    // 缩放成功而输出为空，基本可判 Sixel 模块缺失或不可用，进程内记住不再重试
    if (bmp !== undefined) {
      sixelModuleUsable = false;
    }
    return undefined;
  }
  const sequence = ensureCompleteSixelSequence(stdout);
  if (!sequence) {
    return undefined;
  }
  sixelModuleUsable = true;
  return { sequence, rows: target.rows };
}

/**
 * 共用图像缩放管线：源图字节交 PowerShell System.Drawing 逐步减半消锯齿后
 * 高质量重采样到目标像素尺寸，落 24bpp BMP。half-block 与 sixel 两条渲染链
 * 共用这一段，tail 参数接各自的后处理（读文件 / ConvertTo-Sixel）。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { tmpdir } from "node:os";

import { escapePowerShellSingleQuoted, runPowerShell } from "./powershell.ts";

const RESIZE_BODY = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing

$src = '<SRC>'
$out = '<OUT>'
$cols = <COLS>; $prows = <PROWS>

$source = [System.Drawing.Image]::FromFile($src)

$img = $source
while ($img.Width -gt $cols * 2 -and $img.Height -gt $prows * 2) {
  $w = [Math]::Max($cols, [int]($img.Width / 2))
  $h = [Math]::Max($prows, [int]($img.Height / 2))
  $half = New-Object System.Drawing.Bitmap([int]$w, [int]$h)
  $hg = [System.Drawing.Graphics]::FromImage($half)
  $hg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
  $hg.DrawImage($img, 0, 0, $w, $h)
  $hg.Dispose()
  if ($img -ne $source) { $img.Dispose() }
  $img = $half
}

$bmp = New-Object System.Drawing.Bitmap([int]$cols, [int]$prows, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.DrawImage($img, 0, 0, $cols, $prows)
$g.Dispose()
if ($img -ne $source) { $img.Dispose() }
$source.Dispose()
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Bmp)
$bmp.Dispose()
`;

export interface ResizeOutcome {
  stdout: string;
  bmp: Buffer | undefined;
}

export interface ResizeRequest {
  bytes: Buffer;
  ext: string;
  pixelW: number;
  pixelH: number;
  tail?: string | undefined;
}

export async function resizeToBmp(req: ResizeRequest): Promise<ResizeOutcome> {
  const { bytes, ext, pixelW, pixelH, tail = "" } = req;
  const dir = fs.mkdtempSync(path.join(tmpdir(), "pi-tui-read-image-"));
  const srcPath = path.join(dir, `src.${ext}`);
  const outPath = path.join(dir, "out.bmp");
  try {
    fs.writeFileSync(srcPath, bytes);
    const script =
      RESIZE_BODY.replace("<SRC>", escapePowerShellSingleQuoted(srcPath))
        .replace("<OUT>", escapePowerShellSingleQuoted(outPath))
        .replace("<COLS>", String(pixelW))
        .replace("<PROWS>", String(pixelH)) + tail;
    const stdout = await runPowerShell(script);
    const bmp = fs.existsSync(outPath) ? fs.readFileSync(outPath) : undefined;
    return { stdout, bmp };
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 临时目录清理尽力而为
    }
  }
}

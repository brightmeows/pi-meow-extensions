import assert from "node:assert/strict";
import test from "node:test";

import { halfBlockTarget, parseBmpToBlockArt } from "./blockart.ts";
import { ensureCompleteSixelSequence, buildSixelRenderLines } from "./sixel.ts";

function buildBmp(
  width: number,
  height: number,
  pixel: (x: number, y: number) => [number, number, number],
): Buffer {
  const stride = (width * 3 + 3) & ~3;
  const dataSize = stride * height;
  const buf = Buffer.alloc(54 + dataSize);
  buf.write("BM", 0, "latin1");
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(-height, 22); // Top-down row order
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(dataSize, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const off = 54 + y * stride + x * 3;
      buf[off] = b;
      buf[off + 1] = g;
      buf[off + 2] = r;
    }
  }
  return buf;
}

test("parseBmpToBlockArt: top-down 24bpp BMP 转 truecolor half-block 行", () => {
  const buf = buildBmp(2, 4, (x, y) => [x * 60, y * 30, 128]);
  const lines = parseBmpToBlockArt(buf);
  assert.ok(lines);
  assert.equal(lines.length, 2);
  assert.ok(lines[0]?.includes("\x1b[38;2;"));
  assert.ok(lines[0]?.includes("▀"));
  assert.ok(lines[0]?.endsWith("\x1b[0m"));
});

test("parseBmpToBlockArt: 非 24bpp 或非 BMP 返回 undefined", () => {
  assert.equal(parseBmpToBlockArt(Buffer.from("not a bmp")), undefined);
});

test("halfBlockTarget: 行数上限裁剪后保持等比", () => {
  const target = halfBlockTarget({ widthPx: 4000, heightPx: 3000 });
  assert.ok(target.pixelW >= 20);
  assert.equal(target.pixelH % 2, 0);
  assert.ok(target.pixelH <= 80);
});

test("ensureCompleteSixelSequence: 补 DCS 前缀与终止符", () => {
  assert.equal(ensureCompleteSixelSequence(""), "");
  const seq = ensureCompleteSixelSequence('q"1;1#0;2;0;0;0-');
  assert.ok(seq.startsWith("\x1bP"));
  assert.ok(seq.endsWith("\x1b\\"));
});

test("buildSixelRenderLines: 行数与 marker 结构", () => {
  const lines = buildSixelRenderLines("\x1bPq\x1b\\", 3);
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "");
  assert.ok(lines[2]?.includes("\x1b_Gm=0;"));
  assert.ok(lines[2]?.includes("\x1b[2A"));
});

test(
  "convertToBlockArt: 真 PNG 全链路（System.Drawing）",
  { skip: process.platform !== "win32" },
  async () => {
    const { convertToBlockArt } = await import("./blockart.ts");
    // 1x1 PNG
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const lines = await convertToBlockArt(png, "image/png", png.toString("base64"));
    assert.ok(lines);
    assert.ok(lines.length >= 1);
    assert.ok(lines[0]?.includes("\x1b[38;2;"));
  },
);

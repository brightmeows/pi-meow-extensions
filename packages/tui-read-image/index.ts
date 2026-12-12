/**
 * 给 pi 的 Read 工具结果补内联图片渲染（tui-read-image 包，Windows 专属渲染接管）
 *
 * 根因：pi 的内联图像只支持 kitty graphics 与 iTerm2 OSC 1337（上游拒绝 sixel，
 * 见 earendil-works/pi PR #3603），Windows 链路四层凑不出共同语言：pi 只说
 * kitty，ConPTY 实证剥 kitty APC，kitty 穿不过 Windows 宿主；Windows Terminal
 * 1.22+ 只渲染 sixel；herdr 只透传 kitty（默认配置无 sixel 键），且 pane 内只有
 * TERM=xterm-256color 与 COLORTERM=truecolor，pi 的 auto 探测直接判无协议，
 * read 结果的图片沦为占位卡。Linux 侧没有 ConPTY：herdr 透传 kitty 到 Ghostty
 * 等 kitty 系宿主全链路是活的，缺的只是探测，强设 PI_IMAGE_PROTOCOL=kitty 即可，
 * 不需要本包。
 *
 * 做法：win32 下 pi.registerToolRenderer 接管 read 的 renderResult 槽位
 * （renderCall 槽位省略即内建继承），对结果 content 里的 image block 生成可
 * 显示形态追加在内建组件之下：默认 ANSI half-block（System.Drawing 缩放成
 * 24bpp BMP 后逐像素解析为 truecolor 文本，herdr/ConPTY/nushell 全链路必达）；
 * 非 herdr 会话先试 sixel（Sixel PowerShell 模块，缺失或失败自动落 half-block），
 * HERDR_ENV=1 默认跳过 sixel（herdr 透传未证实），PI_READ_IMAGE_SIXEL=1 强开。
 * 生成是异步任务，完成后 context.invalidate() 触发本行重绘，首帧为生成占位。
 *
 * 契约：read 结果 content 含 { type: "image", data, mimeType } 块
 * （pi message-types 的 ImageContent）；pi-tui 导出 getCellDimensions 与
 * getImageDimensions；渲染器签名与 options.showImages / context.invalidate
 * 语义见 pi extensions.md 的 renderResult 一节。
 *
 * 门控：process.platform === "win32" 且 PI_READ_IMAGE != "off"，其余平台连
 * renderer 都不注册，零行为。
 *
 * 边界：Sixel 模块可用性进程内缓存，首个失败后本进程不再重试；渲染缓存按
 * result 对象挂 WeakMap，展开/收起与会话分支重建共享；单图 PowerShell 转换
 * 上限 60 秒，超时按失败落 half-block。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Container, Spacer, Text, getCapabilities, type Component } from "@earendil-works/pi-tui";

import { convertToBlockArt } from "./internal/blockart.ts";
import { buildSixelRenderLines, convertToSixel } from "./internal/sixel.ts";

interface ImageBlock {
  type: "image";
  data: string;
  mimeType: string;
}

interface CellState {
  status: "pending" | "done" | "failed";
  sixel?: { sequence: string; rows: number } | undefined;
  art?: string[] | undefined;
}

interface RenderState {
  cells: CellState[];
  started: boolean;
}

interface RenderContextLike {
  invalidate: () => void;
}

interface ThemeLike {
  fg: (color: string, text: string) => string;
}

// 四参形状由 pi renderResult 契约固定，豁免 max-params
// oxlint-disable-next-line max-params
type BuiltInRenderResult = (
  result: unknown,
  options: unknown,
  theme: unknown,
  context: unknown,
) => Component;

const cache = new WeakMap<object, RenderState>();

function inHerdrPane(): boolean {
  return process.env["HERDR_ENV"] === "1";
}

function sixelPreferred(): boolean {
  if (inHerdrPane()) {
    return process.env["PI_READ_IMAGE_SIXEL"] === "1";
  }
  return true;
}

function extractImages(result: unknown): ImageBlock[] {
  const content = (result as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) {
    return [];
  }
  return content.filter(
    (block): block is ImageBlock =>
      typeof block === "object" &&
      block !== null &&
      (block as ImageBlock).type === "image" &&
      typeof (block as ImageBlock).data === "string" &&
      typeof (block as ImageBlock).mimeType === "string",
  );
}

function stateFor(resultKey: object, count: number): RenderState {
  const existing = cache.get(resultKey);
  if (existing && existing.cells.length === count) {
    return existing;
  }
  const fresh: RenderState = {
    cells: Array.from({ length: count }, () => ({ status: "pending" as const })),
    started: false,
  };
  cache.set(resultKey, fresh);
  return fresh;
}

async function generateCell(cell: CellState, image: ImageBlock): Promise<void> {
  const bytes = Buffer.from(image.data, "base64");
  if (bytes.length === 0) {
    cell.status = "failed";
    return;
  }
  try {
    if (sixelPreferred()) {
      cell.sixel = await convertToSixel(bytes, image.mimeType, image.data);
    }
    if (!cell.sixel) {
      cell.art = await convertToBlockArt(bytes, image.mimeType, image.data);
    }
    cell.status = cell.sixel || cell.art ? "done" : "failed";
  } catch {
    cell.status = "failed";
  }
}

async function generateAll(images: ImageBlock[], state: RenderState, context: RenderContextLike) {
  await Promise.all(
    images.map((image, index) => generateCell(state.cells[index] ?? { status: "failed" }, image)),
  );
  context.invalidate();
}

function appendCellComponent(container: Container, cell: CellState, theme: ThemeLike): void {
  if (cell.status === "done" && cell.sixel) {
    container.addChild(new Spacer(1));
    container.addChild(new SixelImageComponent(cell.sixel.sequence, cell.sixel.rows));
    return;
  }
  if (cell.status === "done" && cell.art) {
    container.addChild(new Spacer(1));
    container.addChild(new RawLinesComponent(cell.art));
    return;
  }
  const note =
    cell.status === "failed" ? "image preview unavailable" : "rendering image preview...";
  container.addChild(new Text(theme.fg("muted", note), 0, 0));
}

class RawLinesComponent implements Component {
  private readonly lines: string[];
  constructor(lines: string[]) {
    this.lines = lines;
  }
  invalidate(): void {}
  render(): string[] {
    return this.lines;
  }
}

class SixelImageComponent implements Component {
  private readonly sequence: string;
  private readonly rows: number;
  constructor(sequence: string, rows: number) {
    this.sequence = sequence;
    this.rows = rows;
  }
  invalidate(): void {}
  render(): string[] {
    return buildSixelRenderLines(this.sequence, this.rows);
  }
}

export default function (pi: ExtensionAPI) {
  if (process.platform !== "win32") {
    return;
  }
  if (process.env["PI_READ_IMAGE"] === "off") {
    return;
  }

  pi.on("session_start", (_event, ctx) => {
    if (!ctx?.hasUI) {
      return;
    }
    const herdrPlan = inHerdrPane()
      ? `half-block${process.env["PI_READ_IMAGE_SIXEL"] === "1" ? " + sixel 实验" : ""}`
      : "sixel 优先，失败落 half-block";
    const caps = getCapabilities() as { images?: string } | undefined;
    const plan = caps?.images ? `检测到内建协议 (${caps.images})，read-image 让位` : herdrPlan;
    ctx.ui.notify(`read-image 渲染模式: ${plan}`, "info");
  });

  pi.registerToolRenderer((toolName, next) => {
    if (toolName !== "read") {
      return next();
    }
    const builtIn = next() as { renderResult?: BuiltInRenderResult } | undefined;
    const builtInRender = builtIn?.renderResult;
    return {
      // 四参形状由 pi renderResult 契约固定（result/options/theme/context），豁免 max-params
      // oxlint-disable-next-line max-params
      renderResult: (result, options, theme, context) => {
        const opts = options as { isPartial?: boolean; showImages?: boolean };
        const images = extractImages(result);
        const fallbackArgs = [result, options, theme, context] as const;
        // 用户强设了图像协议（terminal.images / PI_IMAGE_PROTOCOL）时内建渲染
        // 自己会画，本包只接管探测不出的场景，避免双份绘制
        const caps = getCapabilities() as { images?: string } | undefined;
        if (
          opts.isPartial ||
          opts.showImages === false ||
          images.length === 0 ||
          Boolean(caps?.images)
        ) {
          return builtInRender ? builtInRender(...fallbackArgs) : new Container();
        }
        const state = stateFor(result as object, images.length);
        const inner = builtInRender ? builtInRender(...fallbackArgs) : new Text("image", 0, 0);
        const container = new Container();
        container.addChild(inner);
        if (!state.started) {
          state.started = true;
          void generateAll(images, state, context as RenderContextLike);
        }
        for (const cell of state.cells) {
          appendCellComponent(container, cell, theme as ThemeLike);
        }
        return container;
      },
    };
  });
}

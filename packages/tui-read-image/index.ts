/**
 * 给 pi 的 Read 工具结果补内联图片渲染（tui-read-image 包，Windows 专属渲染接管）
 *
 * 根因：Windows Terminal 加 herdr 加 pi 这条链路两端协议对不上，传输层并没有坏。
 * pi 的内联图片只支持 kitty graphics 与 iTerm2 OSC 1337（上游拒绝 sixel，见
 * earendil-works/pi PR #3603，理由是依赖外部工具）；herdr 只实现 kitty graphics
 * 并转发给外层终端（配置参考与更新日志均无 sixel）；Windows Terminal 1.22 起只
 * 渲染 sixel，kitty graphics 至今未实现（microsoft/terminal #8389），iTerm2 也不
 * 支持。传输层：系统自带的 conhost 会整段丢弃 kitty APC 与 sixel DCS，微软随
 * Windows Terminal 1.22+ 分发、herdr 的 Windows 包也自带的 ConPTY 运行时则逐
 * 字节透传（逐字节实测见 amanthanvi/noctty 的 windows-vt-conformance；2026-12-16
 * 实测 herdr 0.9.5 自带 conpty.dll 与 OpenConsole.exe，pane 内 kitty 能力查询发出
 * 后无回包），瓶颈只在终端画不出来。于是 read 结果的图片沦为占位卡。herdr
 * 0.9.5 起 pane 内带 TERM_PROGRAM=herdr，pi-tui 上游据此无条件判 images=kitty 且
 * 不分平台（2026-12-15 实测 pi 1.10.0 返回 kitty），该判定在外层终端不支持
 * kitty 时与显示现实冲突，探测结果不可采信。pi 1.10.0 起图片占位不再走各工具
 * 的 renderResult：ToolExecutionComponent 自己扫 result.content 的 image block，
 * 只要 getCapabilities().images 为真就另挂 kitty Image（预留行高并把 APC 透传
 * 给外层终端），read 的渲染槽位拦不住，herdr 加 Windows Terminal 下表现为成片
 * 空行。未显式声明原生协议时，本包在 win32 接管两层：先关内建图片能力，再在
 * read 槽位追加可显示形态。Linux 侧没有 ConPTY 这一层：herdr 透传 kitty 到
 * Ghostty 等 kitty 系宿主全链路是活的，强设 PI_IMAGE_PROTOCOL=kitty 即可让 pi
 * 原生渲染，不需要本包。
 *
 * 关内建图片能力：进程内把 PI_IMAGE_PROTOCOL 默认为 none 并清 pi-tui 探测缓存。
 * 该变量是 pi-tui 的公开环境变量，detectCapabilities 每次都重读，pi 核心随
 * settings 重放 overrides 触发重探测后仍成立；不调 setCapabilityOverrides，它会
 * 整体替换 pi 从 settings 读来的 overrides，也会在 settings 变化时被反向覆盖。
 *
 * 让位：PI_IMAGE_PROTOCOL 或 settings 的 terminal.images 显式声明 kitty、iterm2
 * 时，视为外层终端确实能画原生图（kitty 系宿主跑 herdr，或将来的 Windows
 * Terminal），pi 的优先级是 settings 覆盖环境变量，本包照此判定：此时既不改
 * PI_IMAGE_PROTOCOL 也不清缓存，read 槽位原样返回内建渲染，不画字符画。
 * terminal.images 为 false 是明确的否决，照常接管。只认显式声明，不做运行时
 * kitty 探测：pi 的 stdin 归 TUI 键盘解析器所有，扩展层发查询的回包会被当成
 * 按键吃掉。settings 只在渲染图片结果时读取；扩展失效后 getSettings 会抛错，
 * 兜底退回只看环境变量。
 *
 * 做法：win32 下 pi.registerToolRenderer 接管 read 的 renderResult 槽位；返回值
 * 省略 renderCall 时 pi 1.10.0 用 ToolExecutionComponent 的通用 fallback（工具名
 * 加参数摘要），并非内建 read 的 renderCall。对结果 content 里的 image block
 * 生成可显示形态追加在内建组件之下：默认 ANSI half-block（System.Drawing 缩放成
 * 24bpp BMP 后逐像素解析为 truecolor 文本，herdr/ConPTY/nushell 全链路必达）；
 * 非 herdr 会话先试 sixel（Sixel PowerShell 模块，缺失或失败自动落 half-block），
 * HERDR_ENV=1 默认跳过 sixel（herdr 不解析 sixel），PI_READ_IMAGE_SIXEL=1 强开。
 * 生成是异步任务，完成后 context.invalidate() 触发本行重绘，首帧为生成占位。
 *
 * 外部查看器入口：字符画下方把 read 的 path 参数还原成绝对路径（~ 展开到 home，
 * 相对路径按 context.cwd 解析），做成 OSC 8 链接输出。pi 1.10.0 的 TUI 把链接上
 * 的单击交给系统打开，Windows 走 rundll32 url.dll,FileProtocolHandler，file 协议
 * 落到关联程序；终端不支持超链接时只显示路径。提示写单击不写 Ctrl+点击：
 * Windows Terminal 自己对 OSC 8 链接是 Ctrl+点击打开，Ctrl+点击会由终端与 pi
 * 各开一次。
 *
 * 与 pi 1.10.0 渲染契约的对齐（2026-12-16 探针实测）：
 * - 内建 read renderResult 把 context.lastComponent 当 Text 原地 setText 复用，
 *   而 TUI 传回的 lastComponent 是本包上一帧返回的容器，原样转交会抛
 *   TypeError 并被 pi 吞成 fallback。故返回的容器自持内建 Text，转交内建时替换
 *   lastComponent 字段。
 * - TUI 每次渲染都 new 一个 { content, details } 传入，result 对象身份不稳，
 *   生成结果改按 image block 对象挂 WeakMap：同一行多次渲染与会话分支重建引用
 *   同一批 block，缓存命中。
 * - showImages 与 isPartial 挂在第四个参数 context 上（options 仍带
 *   isPartial），两处兼容读取。
 *
 * 启动提示走 ctx.ui.setStatus（底部状态栏，key read-image），约 5 秒自动清除；
 * 弃用 ctx.ui.notify：notify info 与 pi 默认提示共用 chat 状态行单槽，背靠背
 * 原位覆写互挤且常驻不消失，教训同 models-dev、git-hooks 头注释。
 *
 * 契约：read 结果 content 含 { type: "image", data, mimeType } 块
 * （pi message-types 的 ImageContent）；pi-tui 导出 getCellDimensions、
 * getImageDimensions、resetCapabilitiesCache、getCapabilities 与 hyperlink；
 * 渲染器签名与 lastComponent、context.showImages、context.args、context.cwd、
 * context.invalidate 语义见 pi extensions.md 的 renderResult 一节。
 *
 * 门控：process.platform === "win32" 且 PI_READ_IMAGE != "off"，其余平台连
 * renderer 都不注册，零行为。
 *
 * 边界：Sixel 模块可用性进程内缓存，首个失败后本进程不再重试；单图 PowerShell
 * 转换上限 60 秒，超时按失败落 half-block。
 */

import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  Container,
  getCapabilities,
  hyperlink,
  resetCapabilitiesCache,
  Spacer,
  Text,
  type Component,
} from "@earendil-works/pi-tui";

import { convertToBlockArt } from "./internal/blockart.ts";
import { buildSixelRenderLines, convertToSixel } from "./internal/sixel.ts";

interface ImageBlock {
  type: "image";
  data: string;
  mimeType: string;
}

interface CellState {
  status: "pending" | "done" | "failed";
  started: boolean;
  sixel?: { sequence: string; rows: number } | undefined;
  art?: string[] | undefined;
}

interface RenderOptions {
  isPartial?: boolean | undefined;
  showImages?: boolean | undefined;
}

interface RenderContextLike {
  args?: { path?: unknown } | undefined;
  cwd?: string | undefined;
  isPartial?: boolean | undefined;
  showImages?: boolean | undefined;
  lastComponent?: unknown;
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

// 按 image block 缓存生成结果：TUI 每次渲染传入的 result 都是新对象，block 引用才稳定
const cells = new WeakMap<ImageBlock, CellState>();

type SettingsReader = () => { terminal?: { images?: string | false | undefined } | undefined };

const NATIVE_PROTOCOLS = new Set(["kitty", "iterm2"]);

// 由默认导出注入；扩展失效后调用会抛错，读取处自行兜底
let readSettings: SettingsReader | undefined;

const MODE_HINT_KEY = "read-image";
const MODE_HINT_MS = 5000;
let modeHintTimer: ReturnType<typeof setTimeout> | undefined;

function inHerdrPane(): boolean {
  return process.env["HERDR_ENV"] === "1";
}

function sixelPreferred(): boolean {
  if (inHerdrPane()) {
    return process.env["PI_READ_IMAGE_SIXEL"] === "1";
  }
  return true;
}

/**
 * 显式声明了原生图片协议：settings 的 terminal.images 优先，auto 与未设置时看环境变量，
 * false 是明确的否决。与 pi 核心应用 overrides 的优先级一致。
 */
function declaredNativeProtocol(): boolean {
  let fromSettings: string | false | undefined;
  try {
    fromSettings = readSettings?.().terminal?.images;
  } catch {
    // /reload 后旧实例的 API 已失效，退回只看环境变量
  }
  if (fromSettings === false) {
    return false;
  }
  if (typeof fromSettings === "string" && fromSettings !== "auto") {
    return NATIVE_PROTOCOLS.has(fromSettings.toLowerCase());
  }
  const fromEnv = process.env["PI_IMAGE_PROTOCOL"]?.toLowerCase();
  return fromEnv !== undefined && NATIVE_PROTOCOLS.has(fromEnv);
}

/**
 * Windows 上内建图片能力只会误判成 kitty，关掉它，占位交给本包。
 * 环境里已有显式设置，或已声明原生协议时不动。
 */
function disableBuiltinImages(): void {
  if (declaredNativeProtocol() || process.env["PI_IMAGE_PROTOCOL"]) {
    return;
  }
  process.env["PI_IMAGE_PROTOCOL"] = "none";
  resetCapabilitiesCache();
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

function cellFor(image: ImageBlock): CellState {
  let cell = cells.get(image);
  if (!cell) {
    cell = { status: "pending", started: false };
    cells.set(image, cell);
  }
  return cell;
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

async function generateThenRepaint(
  cell: CellState,
  image: ImageBlock,
  context: RenderContextLike,
): Promise<void> {
  await generateCell(cell, image);
  try {
    context.invalidate();
  } catch {
    // 会话重建后旧行已销毁，失效的 invalidate 无需补救
  }
}

function ensureGenerated(cell: CellState, image: ImageBlock, context: RenderContextLike): void {
  if (cell.started) {
    return;
  }
  cell.started = true;
  void generateThenRepaint(cell, image, context);
}

/** 把 read 的 path 参数还原成绝对路径：~ 展开到 home，相对路径按工具的 cwd 解析。 */
export function resolveReadTarget(rawPath: string, cwd: string): string {
  if (rawPath === "~" || rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return join(homedir(), rawPath.slice(1));
  }
  return isAbsolute(rawPath) ? resolve(rawPath) : resolve(cwd, rawPath);
}

/** 链接文字里 home 前缀缩成 ~，完整路径留在 URL 里。 */
function displayPath(target: string): string {
  const home = homedir();
  return target.startsWith(home) ? `~${target.slice(home.length)}` : target;
}

/** 外部查看器入口行；没有 path 或 cwd 时不出，终端不支持超链接时只显示路径。 */
function externalOpenLine(context: RenderContextLike, theme: ThemeLike): Text | undefined {
  const rawPath = context.args?.path;
  if (typeof rawPath !== "string" || rawPath.length === 0 || typeof context.cwd !== "string") {
    return undefined;
  }
  const target = resolveReadTarget(rawPath, context.cwd);
  const shown = getCapabilities().hyperlinks
    ? hyperlink(displayPath(target), pathToFileURL(target).href)
    : displayPath(target);
  return new Text(`${theme.fg("muted", "在外部查看器打开（单击）：")}${shown}`, 0, 0);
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

/** 自持内建渲染器返回的 Text：内建按 lastComponent 原地 setText，TUI 传回的却是本容器。 */
class PreviewContainer extends Container {
  inner: Component | undefined;
}

export default function (pi: ExtensionAPI) {
  if (process.platform !== "win32") {
    return;
  }
  if (process.env["PI_READ_IMAGE"] === "off") {
    return;
  }
  readSettings = () => pi.getSettings();
  disableBuiltinImages();

  pi.on("session_start", (_event, ctx) => {
    if (!ctx?.hasUI) {
      return;
    }
    const plan = inHerdrPane()
      ? `half-block${process.env["PI_READ_IMAGE_SIXEL"] === "1" ? " + sixel 实验" : ""}`
      : "sixel 优先，失败落 half-block";
    ctx.ui.setStatus(MODE_HINT_KEY, `read-image 渲染模式: ${plan}`);
    clearTimeout(modeHintTimer);
    modeHintTimer = setTimeout(() => {
      try {
        ctx.ui.setStatus(MODE_HINT_KEY, undefined);
      } catch {
        // /reload 后旧 ctx 已失效：重绑流程自己清空状态行
      }
    }, MODE_HINT_MS);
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
        const opts = options as RenderOptions;
        const ctx = context as RenderContextLike;
        const images = extractImages(result);
        const isPartial = opts.isPartial ?? ctx.isPartial;
        const showImages = opts.showImages ?? ctx.showImages;
        // 文本结果两条路径都原样返回内建，只有图片结果才需要查 settings
        const native = images.length > 0 && declaredNativeProtocol();
        const reusable =
          ctx.lastComponent instanceof PreviewContainer ? ctx.lastComponent : undefined;
        // 内建只认它自己上一帧的 Text，不能把 TUI 传回的本包容器转交出去
        const builtInContext = reusable ? { ...ctx, lastComponent: reusable.inner } : context;
        const fallbackArgs = [result, options, theme, builtInContext] as const;
        if (native || isPartial || showImages === false || images.length === 0) {
          return builtInRender ? builtInRender(...fallbackArgs) : new Container();
        }
        const container = reusable ?? new PreviewContainer();
        container.clear();
        container.inner = builtInRender ? builtInRender(...fallbackArgs) : new Text("image", 0, 0);
        container.addChild(container.inner);
        for (const image of images) {
          const cell = cellFor(image);
          ensureGenerated(cell, image, ctx);
          appendCellComponent(container, cell, theme as ThemeLike);
        }
        const openLine = externalOpenLine(ctx, theme as ThemeLike);
        if (openLine) {
          container.addChild(openLine);
        }
        return container;
      },
    };
  });
}

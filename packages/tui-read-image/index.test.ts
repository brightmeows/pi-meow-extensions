import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  getCapabilities,
  resetCapabilitiesCache,
  Text,
  type Container,
} from "@earendil-works/pi-tui";

import readImage, { resolveReadTarget } from "./index.ts";

type RenderResult = (...args: [unknown, unknown, unknown, unknown]) => unknown;

type Resolver = (toolName: string, next: () => unknown) => unknown;

type Preview = Container & { inner?: unknown };

interface FakeContext {
  lastComponent: unknown;
  showImages: boolean;
  isPartial: boolean;
  invalidate: () => void;
  args?: { path?: unknown } | undefined;
  cwd?: string | undefined;
}

interface FakeSettings {
  images?: string | false;
  getSettingsThrows?: boolean;
}

const win32Only = { skip: process.platform !== "win32" };
const theme = { fg: (_color: string, text: string) => text };
const imageResult = { content: [{ type: "image", data: "", mimeType: "image/png" }] };
const expectedLines = ["built-in", "image preview unavailable"];

// 复刻 pi 1.10.0 内建 read renderResult 的复用方式：把 context.lastComponent 当 Text 原地 setText
function builtInMimic(): { render: RenderResult; seen: unknown[] } {
  const seen: unknown[] = [];
  const render: RenderResult = (...args) => {
    const last = (args[3] as { lastComponent?: unknown }).lastComponent;
    seen.push(last);
    const text = (last as Text | undefined) ?? new Text("", 0, 0);
    text.setText("built-in");
    return text;
  };
  return { render, seen };
}

function resolveReadRenderer(builtIn: RenderResult, settings: FakeSettings = {}): RenderResult {
  const resolvers: Resolver[] = [];
  readImage({
    on() {},
    getSettings: () => {
      if (settings.getSettingsThrows) {
        throw new Error("stale");
      }
      return { terminal: { images: settings.images } };
    },
    registerToolRenderer(resolver: Resolver) {
      resolvers.push(resolver);
    },
  } as unknown as ExtensionAPI);
  const definition = resolvers[0]?.("read", () => ({ renderResult: builtIn })) as {
    renderResult: RenderResult;
  };
  return definition.renderResult;
}

function renderContext(overrides: Partial<FakeContext>): FakeContext {
  return {
    lastComponent: undefined,
    showImages: true,
    isPartial: false,
    invalidate() {},
    ...overrides,
  };
}

function renderedLines(component: unknown): string[] {
  return (component as Container).render(80).map((line) => line.trimEnd());
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}

test("二次渲染把内建自己的 Text 交还给内建，容器原位复用", win32Only, () => {
  const builtIn = builtInMimic();
  const render = resolveReadRenderer(builtIn.render);

  const first = render(imageResult, {}, theme, renderContext({})) as Preview;
  assert.deepEqual(renderedLines(first), expectedLines);

  const second = render(imageResult, {}, theme, renderContext({ lastComponent: first })) as Preview;
  assert.equal(second, first);
  assert.deepEqual(renderedLines(second), expectedLines);
  assert.deepEqual(builtIn.seen, [undefined, first.inner]);
  assert.ok(first.inner instanceof Text);
});

test("isPartial、showImages=false 与无图片结果直接返回内建组件", win32Only, () => {
  const builtIn = builtInMimic();
  const render = resolveReadRenderer(builtIn.render);
  const first = render(imageResult, {}, theme, renderContext({})) as Preview;

  const partial = render(
    imageResult,
    {},
    theme,
    renderContext({ lastComponent: first, isPartial: true }),
  );
  assert.ok(partial instanceof Text);
  const hidden = render(
    imageResult,
    {},
    theme,
    renderContext({ lastComponent: first, showImages: false }),
  );
  assert.ok(hidden instanceof Text);
  const textOnly = render(
    { content: [{ type: "text", text: "hello" }] },
    {},
    theme,
    renderContext({}),
  );
  assert.ok(textOnly instanceof Text);
  assert.deepEqual(builtIn.seen, [undefined, first.inner, first.inner, undefined]);
});

test("win32 下关闭内建图片能力，已显式设置的 PI_IMAGE_PROTOCOL 不动", win32Only, () => {
  const savedProtocol = process.env["PI_IMAGE_PROTOCOL"];
  const savedTermProgram = process.env["TERM_PROGRAM"];
  try {
    process.env["TERM_PROGRAM"] = "herdr";
    delete process.env["PI_IMAGE_PROTOCOL"];
    resetCapabilitiesCache();
    assert.equal(getCapabilities().images, "kitty");

    resolveReadRenderer(builtInMimic().render);
    assert.equal(process.env["PI_IMAGE_PROTOCOL"], "none");
    assert.equal(getCapabilities().images, null);

    process.env["PI_IMAGE_PROTOCOL"] = "kitty";
    resolveReadRenderer(builtInMimic().render);
    assert.equal(process.env["PI_IMAGE_PROTOCOL"], "kitty");
  } finally {
    restoreEnv("PI_IMAGE_PROTOCOL", savedProtocol);
    restoreEnv("TERM_PROGRAM", savedTermProgram);
    resetCapabilitiesCache();
  }
});

test("显式声明 kitty 或 iterm2 时让位：不改协议、不关内建、不画字符画", win32Only, () => {
  const savedProtocol = process.env["PI_IMAGE_PROTOCOL"];
  try {
    process.env["PI_IMAGE_PROTOCOL"] = "kitty";
    const envBuiltIn = builtInMimic();
    const envRender = resolveReadRenderer(envBuiltIn.render);
    assert.equal(process.env["PI_IMAGE_PROTOCOL"], "kitty");
    assert.equal(getCapabilities().images, "kitty");
    assert.ok(envRender(imageResult, {}, theme, renderContext({})) instanceof Text);
    assert.deepEqual(envBuiltIn.seen, [undefined]);

    delete process.env["PI_IMAGE_PROTOCOL"];
    resetCapabilitiesCache();
    const settingsBuiltIn = builtInMimic();
    const settingsRender = resolveReadRenderer(settingsBuiltIn.render, { images: "iterm2" });
    assert.equal(process.env["PI_IMAGE_PROTOCOL"], undefined);
    assert.ok(settingsRender(imageResult, {}, theme, renderContext({})) instanceof Text);
    assert.deepEqual(settingsBuiltIn.seen, [undefined]);
  } finally {
    restoreEnv("PI_IMAGE_PROTOCOL", savedProtocol);
    resetCapabilitiesCache();
  }
});

test("terminal.images 为 false 或 auto 时照常接管", win32Only, () => {
  const savedProtocol = process.env["PI_IMAGE_PROTOCOL"];
  try {
    delete process.env["PI_IMAGE_PROTOCOL"];
    const off = resolveReadRenderer(builtInMimic().render, { images: false });
    const offPreview = off(imageResult, {}, theme, renderContext({}));
    assert.deepEqual(renderedLines(offPreview), expectedLines);
    const auto = resolveReadRenderer(builtInMimic().render, { images: "auto" });
    const autoPreview = auto(imageResult, {}, theme, renderContext({}));
    assert.deepEqual(renderedLines(autoPreview), expectedLines);
  } finally {
    restoreEnv("PI_IMAGE_PROTOCOL", savedProtocol);
    resetCapabilitiesCache();
  }
});

test("getSettings 抛错时退回只看环境变量", win32Only, () => {
  const savedProtocol = process.env["PI_IMAGE_PROTOCOL"];
  try {
    delete process.env["PI_IMAGE_PROTOCOL"];
    const unset = resolveReadRenderer(builtInMimic().render, { getSettingsThrows: true });
    assert.equal(process.env["PI_IMAGE_PROTOCOL"], "none");
    const unsetPreview = unset(imageResult, {}, theme, renderContext({}));
    assert.deepEqual(renderedLines(unsetPreview), expectedLines);
    process.env["PI_IMAGE_PROTOCOL"] = "iterm2";
    const declared = resolveReadRenderer(builtInMimic().render, { getSettingsThrows: true });
    assert.ok(declared(imageResult, {}, theme, renderContext({})) instanceof Text);
  } finally {
    restoreEnv("PI_IMAGE_PROTOCOL", savedProtocol);
    resetCapabilitiesCache();
  }
});

test("resolveReadTarget：~ 展开、绝对路径原样、相对路径按 cwd 解析", win32Only, () => {
  const work = String.raw`D:\work`;
  const absolute = String.raw`C:\pics\a.png`;
  assert.equal(resolveReadTarget("~/a.png", work), join(homedir(), "a.png"));
  assert.equal(resolveReadTarget(absolute, work), absolute);
  assert.equal(resolveReadTarget("img/a.png", work), join(work, "img", "a.png"));
});

test("字符画下方附外部查看器入口，超链接按终端能力开关", win32Only, () => {
  const savedLinks = process.env["PI_HYPERLINKS"];
  const shown = String.raw`D:\work\shots\a.png`;
  const label = "在外部查看器打开（单击）：";
  const target = { args: { path: "shots/a.png" }, cwd: String.raw`D:\work` };
  try {
    process.env["PI_HYPERLINKS"] = "1";
    resetCapabilitiesCache();
    const linkedRender = resolveReadRenderer(builtInMimic().render);
    const linked = linkedRender(imageResult, {}, theme, renderContext(target)) as Preview;
    assert.equal(
      renderedLines(linked)[2],
      `${label}\x1b]8;;file:///D:/work/shots/a.png\x1b\\${shown}\x1b]8;;\x1b\\`,
    );

    process.env["PI_HYPERLINKS"] = "0";
    resetCapabilitiesCache();
    const plainRender = resolveReadRenderer(builtInMimic().render);
    const plain = plainRender(imageResult, {}, theme, renderContext(target)) as Preview;
    assert.equal(renderedLines(plain)[2], label + shown);

    const noArgs = plainRender(imageResult, {}, theme, renderContext({})) as Preview;
    assert.equal(renderedLines(noArgs).length, 2);
  } finally {
    restoreEnv("PI_HYPERLINKS", savedLinks);
    resetCapabilitiesCache();
  }
});

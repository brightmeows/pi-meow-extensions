import assert from "node:assert/strict";
import test from "node:test";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import codemodeOutput from "./index.ts";

interface TestEvent {
  toolName: string;
  input: Record<string, unknown>;
}

type ToolCallHandler = (event: TestEvent) => unknown;

function loadHandler(settings: unknown): ToolCallHandler {
  let handler: ToolCallHandler | undefined;
  codemodeOutput({
    on(event: string, fn: ToolCallHandler) {
      if (event === "tool_call") {
        handler = fn;
      }
    },
    getSettings: () => settings,
  } as unknown as ExtensionAPI);
  assert.ok(handler);
  return handler;
}

test("codemode 调用时按配置改写 code，其他工具不动", () => {
  const handler = loadHandler({ codemodeOutput: { maxOutputTokens: 30_000 } });
  const codemodeEvent: TestEvent = { toolName: "codemode", input: { code: "return 1;" } };
  const bashEvent: TestEvent = { toolName: "bash", input: { command: "echo hi" } };
  const before = bashEvent.input["command"];

  handler(codemodeEvent);
  handler(bashEvent);

  assert.equal(codemodeEvent.input["code"], '// @options: {"max_output_tokens": 30000}\nreturn 1;');
  assert.equal(bashEvent.input["command"], before);
});

test("getSettings 抛错时回退默认值", () => {
  let handler: ToolCallHandler | undefined;
  codemodeOutput({
    on(event: string, fn: ToolCallHandler) {
      if (event === "tool_call") {
        handler = fn;
      }
    },
    getSettings() {
      throw new Error("stale");
    },
  } as unknown as ExtensionAPI);
  assert.ok(handler);
  const event: TestEvent = { toolName: "codemode", input: { code: "return 1;" } };
  handler(event);
  assert.equal(event.input["code"], '// @options: {"max_output_tokens": 262144}\nreturn 1;');
});

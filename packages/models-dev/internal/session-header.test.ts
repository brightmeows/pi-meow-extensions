import assert from "node:assert/strict";
import test from "node:test";

import {
  applyCommandCodeSessionHeader,
  COMMAND_CODE_SESSION_HEADER,
  isCommandCodeModel,
} from "./session-header.ts";

test("isCommandCodeModel：识别 provider id 与官方端点", () => {
  assert.equal(isCommandCodeModel({ provider: "commandcode" }), true);
  assert.equal(isCommandCodeModel({ provider: "command-code" }), true);
  assert.equal(
    isCommandCodeModel({ provider: "alias", baseUrl: "https://api.commandcode.ai/provider/v1" }),
    true,
  );
  assert.equal(
    isCommandCodeModel({ provider: "deepseek", baseUrl: "https://api.deepseek.com" }),
    false,
  );
  assert.equal(isCommandCodeModel(undefined), false);
});

test("applyCommandCodeSessionHeader：commandcode 请求写入当前会话 ID", () => {
  const headers: Record<string, string | null> = {};
  applyCommandCodeSessionHeader(
    headers,
    { provider: "commandcode", baseUrl: "https://api.commandcode.ai/provider/v1" },
    "session-1",
  );
  assert.equal(headers[COMMAND_CODE_SESSION_HEADER], "session-1");
});

test("applyCommandCodeSessionHeader：其他 provider 与空会话 ID 不改 headers", () => {
  const headers: Record<string, string | null> = {};
  applyCommandCodeSessionHeader(
    headers,
    { provider: "deepseek", baseUrl: "https://api.deepseek.com" },
    "session-1",
  );
  applyCommandCodeSessionHeader(
    headers,
    { provider: "commandcode", baseUrl: "https://api.commandcode.ai/provider/v1" },
    undefined,
  );
  assert.deepEqual(headers, {});
});

test("applyCommandCodeSessionHeader：覆盖已有的旧会话头", () => {
  const headers: Record<string, string | null> = {
    [COMMAND_CODE_SESSION_HEADER]: "stale-session",
  };
  applyCommandCodeSessionHeader(
    headers,
    { provider: "commandcode", baseUrl: "https://api.commandcode.ai/provider/v1" },
    "fresh-session",
  );
  assert.equal(headers[COMMAND_CODE_SESSION_HEADER], "fresh-session");
});

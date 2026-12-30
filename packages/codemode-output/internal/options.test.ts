import assert from "node:assert/strict";
import test from "node:test";

import {
  applyDefaultMaxOutputTokens,
  DEFAULT_MAX_OUTPUT_TOKENS,
  readMaxOutputTokens,
} from "./options.ts";

test("无 @options 时前置默认 max_output_tokens", () => {
  assert.equal(
    applyDefaultMaxOutputTokens("return 1;", 262_144),
    '// @options: {"max_output_tokens": 262144}\nreturn 1;',
  );
});

test("已有 @options 时保留其他字段并只补 max_output_tokens", () => {
  assert.equal(
    applyDefaultMaxOutputTokens('// @options: {"timeout_ms": 60000}\nreturn 1;', 262_144),
    '// @options: {"timeout_ms":60000,"max_output_tokens":262144}\nreturn 1;',
  );
});

test("已有 @options 时保留行首缩进与 CRLF", () => {
  assert.equal(
    applyDefaultMaxOutputTokens('  // @options: {"timeout_ms": 60000}\r\nreturn 1;', 262_144),
    '  // @options: {"timeout_ms":60000,"max_output_tokens":262144}\r\nreturn 1;',
  );
});

test("已有 max_output_tokens 时尊重单脚本覆盖", () => {
  const code = '// @options: {"max_output_tokens": 5000}\nreturn 1;';
  assert.equal(applyDefaultMaxOutputTokens(code, 262_144), code);
});

test("空脚本、非法 @options 与非对象 JSON 原样返回", () => {
  assert.equal(applyDefaultMaxOutputTokens("  \n", 262_144), "  \n");
  assert.equal(
    applyDefaultMaxOutputTokens("// @options: {bad}\nreturn 1;", 262_144),
    "// @options: {bad}\nreturn 1;",
  );
  assert.equal(
    applyDefaultMaxOutputTokens("// @options: []\nreturn 1;", 262_144),
    "// @options: []\nreturn 1;",
  );
});

test("读取配置：有效正整数生效，缺省或非法回退默认值", () => {
  assert.equal(readMaxOutputTokens({ codemodeOutput: { maxOutputTokens: 30_000 } }), 30_000);
  assert.equal(readMaxOutputTokens({}), DEFAULT_MAX_OUTPUT_TOKENS);
  assert.equal(
    readMaxOutputTokens({ codemodeOutput: { maxOutputTokens: 0 } }),
    DEFAULT_MAX_OUTPUT_TOKENS,
  );
  assert.equal(
    readMaxOutputTokens({ codemodeOutput: { maxOutputTokens: -1 } }),
    DEFAULT_MAX_OUTPUT_TOKENS,
  );
  assert.equal(
    readMaxOutputTokens({ codemodeOutput: { maxOutputTokens: 1.5 } }),
    DEFAULT_MAX_OUTPUT_TOKENS,
  );
  assert.equal(readMaxOutputTokens(undefined), DEFAULT_MAX_OUTPUT_TOKENS);
});

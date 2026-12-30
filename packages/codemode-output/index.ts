/**
 * Codemode 输出上限覆盖扩展（codemode-output）
 *
 * 背景：Pi codemode 脚本输出截断由脚本首行 `// @options: {"max_output_tokens": N}`
 * 控制，默认 10000 tokens，且没有全局 settings 键；靠提示词要求模型每次写 options
 * 既依赖遵从又多一行开销。本包在 `tool_call` 执行前原地改写 `event.input.code`，
 * 确定性注入默认 `max_output_tokens`。
 *
 * 配置：Pi settings 顶层 `codemodeOutput.maxOutputTokens`，正安全整数，缺省或非法
 * 回退 20000（Pi 默认 10000 的两倍）。
 * 语义：无 `@options` 首行时前置一行；已有 `@options` 但无 `max_output_tokens`
 * 时只补该字段并保留其余字段；已有 `max_output_tokens`、`@options` 非法或空脚本
 * 原样放行，交 Pi 原解析和报错。
 * 边界：只处理模型直调 codemode；依赖 Pi `tool_call` 可原地改写 `event.input`
 * 的契约（extensions.md）与 codemode 输入 `{ code: string }`、首行 `@options`
 * 语法（docs/codemode.md）。适配与实测 pi 1.12.0。
 */

import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { applyDefaultMaxOutputTokens, readMaxOutputTokens } from "./internal/options.ts";

interface CodemodeInput extends Record<string, unknown> {
  code: string;
}

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", (event) => {
    if (!isToolCallEventType<"codemode", CodemodeInput>("codemode", event)) {
      return;
    }
    let settings: unknown;
    try {
      settings = pi.getSettings();
    } catch {
      settings = undefined;
    }
    const maxOutputTokens = readMaxOutputTokens(settings);
    event.input.code = applyDefaultMaxOutputTokens(event.input.code, maxOutputTokens);
  });
}

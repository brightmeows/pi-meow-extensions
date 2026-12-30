/** 默认 codemode 输出上限：2^18（262144），Pi 默认 10000 的约 26 倍。 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 2 ** 18;

const OPTIONS_PREFIX = "// @options:";

/**
 * 读取 settings 顶层 `codemodeOutput.maxOutputTokens`；缺省或非法回退默认值。
 */
export function readMaxOutputTokens(settings: unknown): number {
  if (typeof settings !== "object" || settings === null) {
    return DEFAULT_MAX_OUTPUT_TOKENS;
  }
  const config = (settings as { codemodeOutput?: unknown }).codemodeOutput;
  if (typeof config !== "object" || config === null) {
    return DEFAULT_MAX_OUTPUT_TOKENS;
  }
  const value = (config as { maxOutputTokens?: unknown }).maxOutputTokens;
  return isPositiveSafeInteger(value) ? value : DEFAULT_MAX_OUTPUT_TOKENS;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * 将默认 max_output_tokens 注入或合并进 codemode 脚本首行 `// @options:`。
 */
export function applyDefaultMaxOutputTokens(code: string, maxOutputTokens: number): string {
  if (code.trim() === "") {
    return code;
  }
  const lines = code.split("\n");
  const firstRaw = lines[0] ?? "";
  const first = firstRaw.trimStart();
  if (!first.startsWith(OPTIONS_PREFIX)) {
    return `// @options: {"max_output_tokens": ${maxOutputTokens}}\n${code}`;
  }
  const options = parseOptions(first);
  if (options === undefined || options["max_output_tokens"] !== undefined) {
    return code;
  }
  options["max_output_tokens"] = maxOutputTokens;
  const cr = firstRaw.endsWith("\r") ? "\r" : "";
  const indent = firstRaw.slice(0, firstRaw.length - first.length);
  lines[0] = `${indent}${OPTIONS_PREFIX} ${JSON.stringify(options)}${cr}`;
  return lines.join("\n");
}

function parseOptions(firstLine: string): Record<string, unknown> | undefined {
  const raw = firstLine.slice(OPTIONS_PREFIX.length).trim();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

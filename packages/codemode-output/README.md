# @brightmeows/pi-codemode-output

在 codemode 脚本执行前注入 `// @options` 首行默认 `max_output_tokens`，把 Pi 默认的 10000 token 输出截断上限提到可配置值，不依赖提示词。

## 行为

- 仅处理 `toolName === "codemode"` 的 `tool_call`
- 脚本首行无 `// @options:` 时前置 `// @options: {"max_output_tokens": N}`
- 首行已有 `@options` 但无 `max_output_tokens` 时只补该字段，保留 `timeout_ms` 等其他字段
- 已有 `max_output_tokens`、`@options` 非法或空脚本原样放行，交 Pi 原解析与报错

## 配置

Pi settings 顶层配置（`~/.pi/agent/settings.json` 或项目 `.pi/settings.json`）：

```json
{
  "codemodeOutput": {
    "maxOutputTokens": 262144
  }
}
```

`maxOutputTokens` 需为正安全整数；缺省或非法回退 262144（2^18）。每次 `tool_call` 读取当前 `pi.getSettings()`，修改后按 Pi settings 生效时机（`/reload` 或重启）生效。

## 安装

```bash
pi install npm:@brightmeows/pi-codemode-output
```

## 适配版本

实测 pi 1.12.0；依赖 `tool_call` 可原地改写 `event.input` 与 codemode 首行 `// @options:` 契约。

## License

MIT

# @brightmeows/pi-models-dev

models.dev 模型目录导入：协议感知注册、用户配置过滤与覆盖。

## 行为

- 拉取 models.dev 目录（24 小时缓存，离线守卫与刷新合流），按协议判定注册 provider 与模型
- 与内建重名的 provider 走 legacy 注册保留内建 auth 与登录，并按 `id|api` 合并内建 compat 与档位映射；非重名走原生注册，接平台刷新与持久化
- 用户配置 `~/.pi/agent/models-dev.json`（不存在按全量注册运行）：provider 与模型级 `disabled` 黑名单、`api`/`baseUrl`/`name` 覆盖、`compat` 覆盖、救活被协议判定跳过的 provider
- Command Code 会话头兜底：`before_provider_headers` 为 `commandcode` 请求补 `CommandCode-Session-Id`（取当前 session id），
  覆盖 pi 1.12.0 在 compaction / branch summarization 的 `cacheRetention: "none"` 路径丢弃 session affinity 头导致的 `400 session_id_required`

优先级：pi 原生 `models.json` 中显式声明的 provider 受保护（本扩展跳过），模型级 `modelOverrides` 直接生效。

```json
{
  "providers": {
    "<provider-id>": {
      "disabled": false,
      "api": "openai-responses",
      "baseUrl": "https://gw.example.com/v1",
      "compat": { "sendSessionAffinityHeaders": true },
      "models": { "<model-id>": { "disabled": false, "api": "openai-completions", "name": "显示名" } }
    }
  }
}
```

`api` 合法值：anthropic-messages、openai-completions、openai-responses、google-generative-ai、google-vertex、bedrock-converse-stream。配置语法或校验失败时告警并按无配置运行，不崩溃。

`compat` 是 pi 模型 compat 对象的透传覆盖（字段按模型 api 类型解释）：provider 级对所有模型生效，模型级再叠加；覆盖优先级为模型级 > provider 级 > 扩展推断/内建适配。

## 安装

```bash
pi install npm:@brightmeows/pi-models-dev
```

## 适配版本

实测 pi 1.6.0。

## License

MIT

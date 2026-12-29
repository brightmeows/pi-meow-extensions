/**
 * Command Code 会话头兜底（models-dev 内部模块）
 *
 * Command Code Provider API 自 2026-12-23 起要求 /chat/completions、/responses、
 * /messages 携带会话 ID（优先 CommandCode-Session-Id），缺失返回 400
 * session_id_required。pi 1.12.0 的 openai-completions / anthropic-messages 在
 * cacheRetention: "none" 时把 cacheSessionId 置空，使
 * compat.sendSessionAffinityHeaders 不生效；compaction 与 branch summarization
 * 固定 cacheRetention: "none"，因此在 commandcode 上必然触发 400。
 *
 * 本模块提供 before_provider_headers 钩子的纯函数核心：在最终 headers 组装后、
 * HTTP 调用前，为指向 Command Code 的请求无条件写入 CommandCode-Session-Id。
 * 摘要请求同样经过 AgentSession.agent.streamFunction → buildRequestOptions →
 * transformHeaders，因此被这一钩子覆盖。值取 sessionManager.getSessionId()，
 * 同一对话稳定；上游 pi 解耦 session affinity 与 cacheRetention 后可移除。
 */

export const COMMAND_CODE_SESSION_HEADER = "CommandCode-Session-Id";

export interface CommandCodeModelIdentity {
  provider?: string | undefined;
  baseUrl?: string | undefined;
}

/** 模型是否指向 Command Code Provider API（provider id 或官方端点） */
export function isCommandCodeModel(model: CommandCodeModelIdentity | undefined): boolean {
  if (!model) {
    return false;
  }
  if (model.provider === "commandcode" || model.provider === "command-code") {
    return true;
  }
  return model.baseUrl?.includes("api.commandcode.ai") ?? false;
}

/** 为 Command Code 请求补齐会话头；非 Command Code 或空 sessionId 时不动 */
export function applyCommandCodeSessionHeader(
  headers: Record<string, string | null>,
  model: CommandCodeModelIdentity | undefined,
  sessionId: string | undefined,
): void {
  if (!sessionId || !isCommandCodeModel(model)) {
    return;
  }
  headers[COMMAND_CODE_SESSION_HEADER] = sessionId;
}

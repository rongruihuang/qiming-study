import { assistantMessages, parseAssistantResult, validateAssistantInput } from '../src/assistant.js';

export class AssistantError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function modelBaseUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('无效的 API 地址');
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|models)$/, '');
  return url.href.replace(/\/$/, '');
}

function config(env, saved) {
  const base = saved?.baseUrl ?? env.QIMING_AI_BASE_URL?.trim();
  const model = saved?.model ?? env.QIMING_AI_MODEL?.trim();
  if (!base || !model) return null;
  try {
    const timeout = Number(env.QIMING_AI_TIMEOUT_MS || 60000);
    if (!Number.isFinite(timeout) || timeout < 1000 || timeout > 180000) throw new Error();
    const baseUrl = modelBaseUrl(base);
    const usingDeepSeek = new URL(baseUrl).origin === 'https://api.deepseek.com';
    const jsonMode = env.QIMING_AI_JSON_MODE === undefined ? usingDeepSeek : env.QIMING_AI_JSON_MODE === 'true';
    return { baseUrl, model, key: saved ? saved.key : env.QIMING_AI_API_KEY?.trim(), timeout, jsonMode };
  } catch { throw new AssistantError('模型服务配置无效，请检查模型设置。', 503); }
}

export function assistantStatus(env = process.env, saved) {
  try {
    const settings = config(env, saved);
    return settings ? { status: 'ready', model: settings.model, message: '模型已配置，可发送问题。' }
      : { status: 'unconfigured', model: '', message: '模型尚未连接，可以先准备请求或手动导入结果。' };
  } catch (error) { return { status: 'invalid', model: '', message: error.message }; }
}

async function limitedText(response, limit = 2000000) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new AssistantError('模型响应过大，请减少生成数量。', 502);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new AssistantError('模型服务返回了空响应。', 502);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new AssistantError('模型响应过大，请减少生成数量。', 502);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}

async function providerJson(settings, path, { body, signal, timeoutMs }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(settings.baseUrl + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }),
        ...(settings.key && { Authorization: `Bearer ${settings.key}` }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw new AssistantError('模型服务验证失败，请检查 API 密钥与访问权限。', 502);
      if (response.status === 404) throw new AssistantError(path === '/models'
        ? '服务未提供模型列表，可手动填写模型名称。' : '模型或接口不存在，请检查模型名称和服务地址。', 502);
      if (response.status === 429) throw new AssistantError('模型服务请求过于频繁或额度不足，请稍后重试。', 429);
      throw new AssistantError(`模型服务暂时不可用（${response.status}），请稍后重试。`, 502);
    }
    return JSON.parse(await limitedText(response));
  } catch (error) {
    if (signal?.aborted) throw new AssistantError('请求已取消。', 499);
    if (timeout.aborted) throw new AssistantError('模型响应超时，请稍后重试。', 504);
    if (error instanceof AssistantError) throw error;
    throw new AssistantError('无法读取模型服务响应，请检查连接和接口配置。', 502);
  }
}

const NON_CHAT_OPENAI = /(?:^|[-_/])(?:embedding|moderation|whisper|tts|dall-e|realtime|transcribe|audio|image|search|voice|live|sora)(?:[-_./]|$)/i;
export const isModelId = value => typeof value === 'string' && /^[^\s\x00-\x1F\x7F]{1,300}$/.test(value);

export async function listModels(settings, signal) {
  const payload = await providerJson(settings, '/models', { signal, timeoutMs: 15000 });
  if (!Array.isArray(payload?.data)) throw new AssistantError('服务未返回可识别的模型列表，可手动填写模型名称。', 502);
  const models = new Set();
  for (const model of payload.data) {
    const id = model?.id;
    if (!isModelId(id) || id === settings.key || (settings.key?.length >= 12 && id.includes(settings.key))) continue;
    if (settings.provider === 'openai' && NON_CHAT_OPENAI.test(id)) continue;
    if (Array.isArray(model.output_modalities) && !model.output_modalities.includes('text')) continue;
    models.add(id);
  }
  return [...models].sort((left, right) => left.localeCompare(right, 'en', { numeric: true })).slice(0, 500);
}

// Model integration point for both the assistant and the settings connection test.
export async function callModel(messages, { signal, env = process.env, saved, test = false } = {}) {
  const settings = config(env, saved);
  if (!settings) throw new AssistantError('模型尚未连接，请在设置中接入模型，或复制请求后手动导入结果。', 503);
  const payload = await providerJson(settings, '/chat/completions', {
    signal, timeoutMs: test ? Math.min(settings.timeout, 25000) : settings.timeout,
    body: { model: settings.model, messages, stream: false,
      ...(settings.jsonMode && { response_format: { type: 'json_object' } }) },
  });
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new AssistantError('模型未返回文本结果，请检查模型是否支持对话接口。', 502);
  return content;
}

export async function readAssistantJson(request, limit = 512000) {
  if (['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) throw new AssistantError('请从当前工作台发起请求。', 403);
  if (request.headers.origin) {
    let origin;
    try { origin = new URL(request.headers.origin); } catch { throw new AssistantError('请求来源无效。', 403); }
    if (origin.host !== request.headers.host) throw new AssistantError('请从当前工作台发起请求。', 403);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) throw new AssistantError('请使用 JSON 格式发送问题。', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new AssistantError('本次请求过大，请减少输入后重试。', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AssistantError('请求不是有效的 JSON。'); }
}

function parseModelResult(raw, sources, action) {
  try {
    return parseAssistantResult(raw, sources, action);
  } catch (error) {
    // Some models add prose outside the JSON. Recover only one complete object.
    const start = raw.indexOf('{');
    if (start < 0 || raw.length > 160000 || /^\s*\[/.test(raw)) throw error;
    let depth = 0;
    let quoted = false;
    for (let index = start; index < raw.length; index++) {
      const character = raw[index];
      if (quoted && character === '\\') index++;
      else if (character === '"') quoted = !quoted;
      else if (!quoted && character === '{') depth++;
      else if (!quoted && character === '}' && --depth === 0) {
        if (/[{}]/.test(raw.slice(index + 1))) break;
        return parseAssistantResult(raw.slice(start, index + 1), sources, action);
      }
    }
    throw error;
  }
}

export async function receiveAssistant(request, { signal, env = process.env, saved } = {}) {
  const payload = await readAssistantJson(request);
  let input;
  try { input = validateAssistantInput(payload); }
  catch (error) { throw new AssistantError(error.message); }
  const raw = await callModel(assistantMessages(input), { signal, env, saved });
  try { return parseModelResult(raw, input.sources, input.action); }
  catch (error) { throw new AssistantError(error.message, 502); }
}

import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AssistantError, assistantStatus, callModel, isModelId, listModels, modelBaseUrl, readAssistantJson } from './assistant.js';

const PRESETS = { openai: 'https://api.openai.com/v1', deepseek: 'https://api.deepseek.com' };
const defaultFile = fileURLToPath(new URL('../.qiming/secrets/assistant-settings.json', import.meta.url));

export function isLocalSettingsRequest(request) {
  return /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(request.socket.remoteAddress || '')
    && /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(request.headers.host || '')
    && !['cross-site', 'same-site'].includes(request.headers['sec-fetch-site']);
}

function envSettings(env) {
  if (!env.QIMING_AI_BASE_URL?.trim()) return null;
  let baseUrl;
  try { baseUrl = modelBaseUrl(env.QIMING_AI_BASE_URL.trim()); } catch { return null; }
  const provider = Object.keys(PRESETS).find(id => PRESETS[id] === baseUrl) || 'custom';
  return { provider, baseUrl, model: env.QIMING_AI_MODEL?.trim() || '', key: env.QIMING_AI_API_KEY?.trim() || '' };
}

export async function openAssistantSettings(env = process.env) {
  const file = resolve(env.QIMING_AI_SETTINGS_FILE || defaultFile);
  const fallback = envSettings(env);
  let saved;
  try {
    const stored = JSON.parse(await readFile(file, 'utf8'));
    if (!stored || !isModelId(stored.model) || typeof stored.key !== 'string'
      || (stored.provider !== 'custom' && PRESETS[stored.provider] !== stored.baseUrl)
      || modelBaseUrl(stored.baseUrl) !== stored.baseUrl) throw new Error('Invalid model settings');
    await chmod(file, 0o600);
    saved = stored;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('无法读取本机模型设置，请在设置页重新保存。');
  }

  function publicSettings() {
    const current = saved || fallback;
    const status = assistantStatus(env, saved);
    return { ...status, editable: true, provider: current?.provider || 'openai',
      baseUrl: current?.baseUrl || '', hasKey: Boolean(current?.key), model: current?.model || '' };
  }

  function selection(input, needsModel) {
    const provider = input?.provider;
    if (provider !== 'custom' && !Object.hasOwn(PRESETS, provider)) throw new AssistantError('请选择模型服务。');
    let baseUrl = PRESETS[provider];
    if (provider === 'custom') {
      if (typeof input.baseUrl !== 'string' || input.baseUrl.length > 1024) throw new AssistantError('请输入有效的 API 地址。');
      try { baseUrl = modelBaseUrl(input.baseUrl.trim()); }
      catch { throw new AssistantError('请输入有效的 HTTP 或 HTTPS API 地址。'); }
    }
    const current = saved || fallback;
    const sameService = current?.provider === provider && current.baseUrl === baseUrl;
    let key = sameService ? current.key : '';
    if (input.key !== undefined) {
      if (typeof input.key !== 'string' || input.key.length > 4096 || !/^[\x21-\x7E]*$/.test(input.key.trim())) {
        throw new AssistantError('API 密钥格式无效，请重新粘贴。');
      }
      key = input.key.trim();
    }
    if (!key && provider !== 'custom') throw new AssistantError('请输入该服务的 API 密钥。');
    const model = typeof input.model === 'string' ? input.model.trim() : '';
    if (needsModel && !isModelId(model)) throw new AssistantError('请选择或填写有效的模型名称。');
    if (needsModel && (model === key || (key.length >= 12 && model.includes(key)))) throw new AssistantError('模型名称不能包含 API 密钥。');
    return { provider, baseUrl, key, model };
  }

  let writes = Promise.resolve();
  async function save(input) {
    const write = writes.then(async () => {
      const next = selection(input, true);
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
        await rename(temporary, file);
      } catch {
        await unlink(temporary).catch(() => {});
        throw new AssistantError('无法保存模型设置，请检查本机存储权限后重试。', 500);
      }
      saved = next;
      return publicSettings();
    });
    writes = write.catch(() => {});
    return write;
  }

  return {
    current: () => saved,
    async request(request, action, signal) {
      if (!isLocalSettingsRequest(request)) {
        if (request.method === 'GET') return { ...assistantStatus(env, saved), editable: false };
        throw new AssistantError('请在运行启明的电脑上通过本机地址管理模型设置。', 403);
      }
      if (request.method === 'GET') return publicSettings();
      const input = await readAssistantJson(request, 32000);
      if (action === 'settings') return save(input);
      if (action === 'models') return { models: await listModels(selection(input, false), signal) };
      await callModel([{ role: 'user', content: 'Connection test. Return a small JSON object: {"ok":true}.' }],
        { saved: selection(input, true), env, signal, test: true });
      return { ok: true };
    },
  };
}

import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, KeyRound, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from './ui.jsx';

async function settingsRequest(action, body, signal) {
  const response = await fetch(`/api/assistant/${action}`, {
    signal,
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || '暂时无法连接工作台服务，请重试。');
  return data;
}

export function AssistantServiceSettings() {
  const [saved, setSaved] = useState(null);
  const [provider, setProvider] = useState('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [key, setKey] = useState('');
  const [withoutKey, setWithoutKey] = useState(false);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState('');
  const [manual, setManual] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState('loading');
  const [feedback, setFeedback] = useState(null);
  const active = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    settingsRequest('settings', null, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setSaved(data);
      setProvider(data.provider || 'openai');
      setBaseUrl(data.baseUrl || '');
      setModel(data.model || '');
      setManual(data.provider === 'custom' && !data.model);
    }).catch(error => {
      if (!controller.signal.aborted) setFeedback({ error: true, text: error.message });
    }).finally(() => {
      if (!controller.signal.aborted) { active.current = null; setBusy(''); }
    });
    return () => active.current?.abort();
  }, [attempt]);

  const custom = provider === 'custom';
  const matchingSavedService = saved?.provider === provider && (!custom || baseUrl.trim() === saved.baseUrl);
  const hasSavedKey = matchingSavedService && saved.hasKey;
  const canConnect = custom ? Boolean(baseUrl.trim()) : Boolean(key.trim() || hasSavedKey);
  const listedModels = [...new Set([...(model && !manual ? [model] : []), ...models])];

  function changeProvider(next) {
    setProvider(next);
    setBaseUrl(next === saved?.provider ? saved.baseUrl : '');
    setKey('');
    setWithoutKey(false);
    setModels([]);
    setModel(next === saved?.provider ? saved.model : '');
    setManual(next === 'custom' && !(next === saved?.provider && saved.model));
    setFeedback(null);
  }

  async function run(action) {
    if (active.current || !canConnect || (action !== 'models' && !model.trim())) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(action);
    setFeedback(null);
    const credentials = withoutKey ? { key: '' } : key.trim() ? { key: key.trim() } : {};
    try {
      const data = await settingsRequest(action, { provider, baseUrl, model: model.trim(), ...credentials }, controller.signal);
      if (controller.signal.aborted) return;
      if (action === 'models') {
        setModels(data.models);
        if (data.models.length) {
          setManual(false);
          setModel(data.models.includes(model) ? model : data.models.length === 1 ? data.models[0] : '');
        } else setManual(true);
        setFeedback({ text: data.models.length ? `已读取 ${data.models.length} 个模型。请选择要使用的模型。` : '服务未返回文本模型，可手动填写模型名称。' });
      } else if (action === 'test') {
        setFeedback({ text: '连接成功，所选模型已返回回复。' });
      } else {
        setSaved(data);
        setBaseUrl(data.baseUrl);
        setModel(data.model);
        setKey('');
        setWithoutKey(false);
        setFeedback({ text: '模型已保存，学习助教现在可以使用。' });
      }
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ error: true, text: error.message });
    } finally {
      if (!controller.signal.aborted) { active.current = null; setBusy(''); }
    }
  }

  return <>
    <div className="section-head"><Sparkles size={21} /><h2>学习助教 · 模型 API</h2></div>
    <p className="section-description">{saved?.status === 'ready' ? <>当前模型 <strong>{saved.model}</strong></> : '选择服务并输入 API 密钥，再从列表选择模型。'}</p>
    {!saved && (busy ? <p role="status" className="small-muted">正在读取模型设置…</p> :
      <Button variant="secondary" onClick={() => { setBusy('loading'); setFeedback(null); setAttempt(value => value + 1); }}><RefreshCw size={15} />重试</Button>)}
    {saved && !saved.editable && <p className="info-callout">请在运行启明的电脑上通过本机地址管理模型设置。</p>}
    {saved?.editable && <form className="study-form assistant-model-form" onSubmit={event => { event.preventDefault(); run(model.trim() ? 'settings' : 'models'); }}>
      <div className="fields-pair">
        <label>模型服务<select value={provider} disabled={Boolean(busy)} onChange={event => changeProvider(event.target.value)}>
          <option value="openai">OpenAI</option><option value="deepseek">DeepSeek</option><option value="custom">自定义兼容 API</option>
        </select></label>
        <label>API 密钥{custom && <span className="optional">服务无需鉴权时可留空</span>}
          <input type="password" autoComplete="new-password" spellCheck={false} maxLength={4096} value={key}
            disabled={Boolean(busy) || withoutKey} placeholder={hasSavedKey ? '已配置，留空继续使用' : '粘贴 API 密钥'} onChange={event => {
              setKey(event.target.value); setModels([]); setFeedback(null);
            }} />
        </label>
      </div>
      {custom && <label>API 地址<input type="url" maxLength={1024} value={baseUrl} placeholder="https://api.example.com/v1" disabled={Boolean(busy)}
        onChange={event => { setBaseUrl(event.target.value); setModels([]); setModel(''); setWithoutKey(false); setFeedback(null); }} /></label>}
      {custom && hasSavedKey && <label className="assistant-key-clear"><input type="checkbox" checked={withoutKey} disabled={Boolean(busy)}
        onChange={event => { setWithoutKey(event.target.checked); setKey(''); setModels([]); setFeedback(null); }} />使用无密钥连接</label>}
      <div className="assistant-model-picker">
        {manual ? <label>模型名称<input value={model} maxLength={300} placeholder="填写服务提供的模型名称" disabled={Boolean(busy)} onChange={event => { setModel(event.target.value); setFeedback(null); }} /></label>
          : <label>选择模型<select value={model} disabled={Boolean(busy)} onChange={event => { setModel(event.target.value); setFeedback(null); }}>
            <option value="">{listedModels.length ? '请选择模型' : '请先读取模型列表'}</option>
            {listedModels.map(name => <option key={name} value={name}>{name}</option>)}
          </select></label>}
        <Button variant="secondary" disabled={Boolean(busy) || !canConnect} onClick={() => run('models')}><RefreshCw size={15} />{busy === 'models' ? '读取中…' : '读取模型'}</Button>
      </div>
      <button type="button" className="text-link assistant-model-toggle" disabled={Boolean(busy)} onClick={() => { setManual(value => !value); setFeedback(null); }}>
        {manual ? '改用模型列表' : '手动填写模型名称'}
      </button>
      <p className="small-muted assistant-secret-note"><KeyRound size={14} />保存的密钥存放在运行启明的电脑上。</p>
      <div className="study-actions">
        <Button type="submit" disabled={Boolean(busy) || !canConnect || !model.trim()}><Check size={15} />{busy === 'settings' ? '保存中…' : '保存模型'}</Button>
        <Button variant="secondary" disabled={Boolean(busy) || !canConnect || !model.trim()} onClick={() => run('test')}>{busy === 'test' ? '测试中…' : '测试连接'}</Button>
        {saved.status === 'ready' && <a href="#/assistant" className="text-link assistant-model-open">打开学习助教 <ArrowRight size={14} /></a>}
      </div>
    </form>}
    {feedback && <p className={feedback.error ? 'inline-error' : 'inline-success'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </>;
}

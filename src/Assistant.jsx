import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, ChevronDown, Clipboard, FileText, Layers3, ListChecks, MessageCircle, RefreshCw, Send, Sparkles, Square } from 'lucide-react';
import { Button, PageHeading } from './ui.jsx';
import { CardText } from './StudyFields.jsx';
import { listLessons, makeId } from './study.js';
import { lessonRef, lessonRefKey } from './lessonLinks.js';
import { ASSISTANT_TASKS, CONTEXT_LIMIT, assistantHistory, isAssistantSourceHref, lessonSource, noteSource,
  parseAssistantResult, portableRequest, prepareSources, sendAssistantRequest, validateAssistantInput } from './assistant.js';
import './assistant.css';

const DEFAULT_PROMPTS = {
  explain: '请讲解这份材料的关键概念，并举一个例子。',
  questions: '请根据当前材料出 3 道题，让我先独立作答。',
  cards: '请把这份材料中容易忘记的知识点整理成闪卡。',
  summary: '请整理这份材料的重点、常见误区和复习清单。',
};
const TASK_ICONS = { explain: MessageCircle, questions: ListChecks, cards: Layers3, summary: FileText };

function useAssistantStatus() {
  const [service, setService] = useState({ status: 'loading', model: '', message: '正在检查模型连接…' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 8000);
    fetch('/api/assistant/status', { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!['ready', 'unconfigured', 'invalid'].includes(data.status)) throw new Error();
        if (active) setService(data);
      }).catch(() => {
        if (active) setService({ status: 'offline', model: '', message: '暂时无法连接工作台服务，可以先准备请求。' });
      }).finally(() => window.clearTimeout(timer));
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [attempt]);
  return [service, () => { setService({ status: 'loading', model: '', message: '正在检查模型连接…' }); setAttempt(value => value + 1); }];
}

function ConnectionBadge({ service }) {
  return <span className={`assistant-connection ${service.status === 'ready' ? 'is-ready' : ''}`} title={service.message}>
    <span />{service.status === 'ready' ? '模型已配置' : service.status === 'loading' ? '检查连接中' : '模型待连接'}
  </span>;
}

export function AssistantSources({ sources, ids, compact = false }) {
  const chosen = ids ? sources.filter(source => ids.includes(source.id)) : sources;
  if (!chosen.length) return null;
  return <div className={`assistant-sources ${compact ? 'is-compact' : ''}`}>
    {chosen.map(source => <details key={source.id}>
      <summary><BookOpen size={13} /><span>[{source.id}] {source.title}</span><ChevronDown size={13} /></summary>
      {source.body && <p className="assistant-excerpt">{source.body.slice(0, 400)}{source.body.length > 400 ? '…' : ''}</p>}
      {isAssistantSourceHref(source.href) && <a href={source.href} className="text-link">打开来源 <ArrowRight size={12} /></a>}
    </details>)}
  </div>;
}

export function SavedAssistantSources({ provenance, includeLessons = true }) {
  if (provenance?.kind !== 'assistant') return null;
  const sources = Array.isArray(provenance.sources) ? provenance.sources.filter(source => typeof source?.title === 'string'
    && (includeLessons || typeof source.href !== 'string' || !/^#\/lesson[/?]/.test(source.href))) : [];
  return <div className="saved-assistant-sources"><Sparkles size={12} /><span>助教整理</span>{sources.map((source, index) =>
    isAssistantSourceHref(source.href) ? <a key={index} href={source.href} title={source.excerpt}>来源：{source.title}</a>
      : <span key={index}>来源：{source.title}</span>)}</div>;
}

function ResultGroup({ type, initial, meta, actions }) {
  const [items, setItems] = useState(() => initial.map(item => ({ ...item, selected: true, saved: false })));
  const [subject, setSubject] = useState(meta.subject || '通用学习');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const selected = items.filter(item => item.selected && !item.saved);
  const labels = { cards: ['闪卡预览', '加入闪卡', '闪卡'], questions: ['自测练习', '加入题库', '题目'], notes: ['笔记预览', '保存到知识库', '笔记'] }[type];
  function update(index, values) {
    setItems(current => current.map((item, at) => at === index ? { ...item, ...values, saved: false, selected: true } : item));
    setFeedback(null);
  }
  async function save() {
    if (busy || !selected.length) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await actions.saveAssistantRecords(type, selected, { ...meta, subject });
      if (!result) throw new Error('保存失败，请检查可用空间后重试。');
      setItems(current => current.map(item => item.selected && !item.saved ? { ...item, saved: true } : item));
      const added = result.count ? `已保存 ${result.count} 条${labels[2]}。` : '';
      const linked = result.linked ? `已将 ${result.linked} 条已有${labels[2]}关联到本节。` : '';
      setFeedback({ text: [added, linked].filter(Boolean).join(' ') || '这些内容已存在，未重复添加。' });
    } catch (error) { setFeedback({ error: true, text: error.message }); }
    finally { setBusy(false); }
  }
  return <section className="assistant-result-group" aria-label={labels[0]}>
    <div className="assistant-result-heading"><strong>{labels[0]}</strong><span>{items.length} 条 · 可编辑后保存</span></div>
    {items.map((item, index) => <article className="assistant-artifact" key={index}>
      <label className="assistant-select"><input type="checkbox" checked={item.selected} disabled={busy || item.saved}
        onChange={event => setItems(current => current.map((value, at) => at === index ? { ...value, selected: event.target.checked } : value))} />
        <span>{type === 'questions' ? `第 ${index + 1} 题` : type === 'cards' ? `闪卡 ${index + 1}` : '保存这篇笔记'}</span>
        {item.saved && <small><Check size={12} />已保存</small>}
      </label>
      {type === 'cards' && <div className="study-form">
        <label>正面<textarea value={item.front} disabled={busy} rows={2} maxLength={16000} onChange={event => update(index, { front: event.target.value })} /></label>
        <label>背面<textarea value={item.back} disabled={busy} rows={2} maxLength={16000} onChange={event => update(index, { back: event.target.value })} /></label>
      </div>}
      {type === 'questions' && <>
        <CardText value={item.prompt} />
        <label className="assistant-answer-draft">我的作答（临时自测）<textarea rows={2} placeholder="先试着作答，再查看提示与答案。加入题库后可记录答题结果。" maxLength={16000} /></label>
        {item.hint && <details className="assistant-solution"><summary>给一点提示 <ChevronDown size={14} /></summary><CardText value={item.hint} /></details>}
        <details className="assistant-solution"><summary>查看答案与解析 <ChevronDown size={14} /></summary>
          <CardText value={item.answer} /><CardText value={item.explanation} />
        </details>
        <details className="assistant-solution"><summary>编辑题目 <ChevronDown size={14} /></summary><div className="study-form">
          {[['prompt', '题干'], ['hint', '提示'], ['answer', '参考答案'], ['explanation', '分步解析']].map(([key, label]) =>
            <label key={key}>{label}<textarea disabled={busy} value={item[key]} rows={2} maxLength={16000} onChange={event => update(index, { [key]: event.target.value })} /></label>)}
        </div></details>
      </>}
      {type === 'notes' && <div className="study-form">
        <label>标题<input disabled={busy} value={item.title} maxLength={150} onChange={event => update(index, { title: event.target.value })} /></label>
        <label>内容<textarea disabled={busy} value={item.body} rows={6} maxLength={30000} onChange={event => update(index, { body: event.target.value })} /></label>
      </div>}
      <AssistantSources sources={meta.sources} ids={item.sourceIds} compact />
    </article>)}
    <div className="assistant-save-bar study-form">
      <label>保存主题<input value={subject} maxLength={100} disabled={busy} onChange={event => {
        setSubject(event.target.value); setItems(current => current.map(item => ({ ...item, saved: false }))); setFeedback(null);
      }} /></label>
      <Button disabled={busy || !selected.length || !subject.trim()} onClick={save}><Check size={15} />{busy ? '保存中…' : `${labels[1]}${selected.length ? `（${selected.length}）` : ''}`}</Button>
    </div>
    {feedback && <p className={feedback.error ? 'inline-error' : 'inline-success'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}
      {!feedback.error && <> <a className="text-link" href={`#/${type}`}>打开{type === 'notes' ? '知识库' : type === 'cards' ? '闪卡复习' : '题库'}</a></>}
    </p>}
  </section>;
}

function AssistantReply({ message, actions, onFollowup }) {
  const { result, meta } = message;
  return <article className="assistant-message assistant-message-reply">
    <div className="assistant-message-label"><span className="assistant-avatar"><Sparkles size={15} /></span><strong>启明助教</strong><small>{message.manual ? '手动导入' : '模型回答'}</small></div>
    <CardText value={result.reply} />
    <AssistantSources sources={meta.sources} ids={result.sourceIds} compact />
    {!!result.questions.length && <ResultGroup type="questions" initial={result.questions} meta={meta} actions={actions} />}
    {!!result.cards.length && <ResultGroup type="cards" initial={result.cards} meta={meta} actions={actions} />}
    {result.note && <ResultGroup type="notes" initial={[result.note]} meta={meta} actions={actions} />}
    {!result.note && <details className="assistant-save-reply"><summary>将这段讲解保存为笔记 <ChevronDown size={14} /></summary>
      <ResultGroup type="notes" initial={[{ title: `${meta.subject || '学习'} · 助教讲解`.slice(0, 150), body: result.reply, sourceIds: result.sourceIds }]} meta={meta} actions={actions} />
    </details>}
    <div className="assistant-followups">
      <button type="button" onClick={() => onFollowup('explain', '请换一个更直观的例子解释刚才的内容。')}>换个例子</button>
      <button type="button" onClick={() => onFollowup('questions', '请围绕刚才讨论的知识点出题，让我先自己做。')}>考考我</button>
      <button type="button" onClick={() => onFollowup('cards', '请把刚才讨论的易忘点整理成闪卡。')}>做成闪卡</button>
    </div>
  </article>;
}

export function AssistantPanel({ candidates = [], subject = '通用学习', lesson, actions, initialAction = 'explain', intent, embedded = false }) {
  const [service, reload] = useAssistantStatus();
  const [action, setAction] = useState(Object.hasOwn(ASSISTANT_TASKS, initialAction) ? initialAction : 'explain');
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pasted, setPasted] = useState('');
  const [copyFallback, setCopyFallback] = useState(false);
  const controller = useRef(null);
  const input = useRef(null);
  const thread = useRef(null);
  const sources = prepareSources(candidates);
  const ready = service.status === 'ready';
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (intent) { setAction(intent.action); setQuestion(DEFAULT_PROMPTS[intent.action]); input.current?.focus({ preventScroll: true }); }
  }, [intent]);
  useEffect(() => {
    if (thread.current && messages.length) thread.current.scrollTop = thread.current.scrollHeight;
  }, [messages.length, busy]);

  function choose(next, prompt = DEFAULT_PROMPTS[next]) {
    if (busy) return;
    setAction(next); setQuestion(prompt); input.current?.focus({ preventScroll: true });
  }
  function finish(result, request, manual = false) {
    const meta = { sources: request.sources, subject: request.subject, lesson: request.lesson };
    setMessages(current => [...current,
      { id: makeId(), role: 'user', content: request.message },
      { id: makeId(), role: 'assistant', result, meta, manual }]);
    setPending(null); setPasted(''); setQuestion(''); setCopyFallback(false); setNotice(''); setError('');
  }
  async function run(request) {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    let timedOut = false;
    const timer = window.setTimeout(() => { timedOut = true; abort.abort(); }, 190000);
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await sendAssistantRequest(request, abort.signal);
      if (!abort.signal.aborted && controller.current === abort) finish(result, request);
    } catch (failure) {
      if (controller.current === abort) setError(timedOut ? '请求超时，请稍后重试。' : abort.signal.aborted ? '已停止生成，可以修改问题后重试。' : failure.message);
    } finally {
      window.clearTimeout(timer);
      if (controller.current === abort) { controller.current = null; setBusy(false); }
    }
  }
  function stop(event) {
    // Prevent the same click from submitting when the composer switches back.
    event.preventDefault();
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setError('已停止生成，可以修改问题后重试。');
  }
  function submit(event) {
    event.preventDefault();
    if (busy) return;
    try {
      const history = assistantHistory(messages);
      const payload = validateAssistantInput({ action, message: question.trim() || DEFAULT_PROMPTS[action], sources, history });
      const request = { ...payload, subject, lesson };
      setPending(request); setError(''); setPasted(''); setCopyFallback(false); setNotice('');
      if (ready) run(request);
      else setNotice('请求已准备。复制到你使用的模型，再将返回的 JSON 粘贴到下方，即可预览和保存。');
    } catch (failure) { setError(failure.message); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(portableRequest(pending)); setNotice('请求已复制，包含提交时的材料和最近对话。'); }
    catch { setCopyFallback(true); setNotice('请从下方选中并复制请求。'); }
  }
  function importResult() {
    try { finish(parseAssistantResult(pasted, pending.sources, pending.action), pending, true); }
    catch (failure) { setError(failure.message); }
  }
  return <section className={`panel assistant-panel ${embedded ? 'is-embedded' : ''}`} aria-label="学习助教">
    <header className="assistant-panel-head"><div><span className="assistant-avatar"><Sparkles size={19} /></span><span><strong>学习助教</strong><small>理解 · 自测 · 留下知识</small></span></div>
      {ready ? <a href="#/settings?section=model" className="assistant-active-model" title={`模型设置（当前使用 ${service.model}）`}><span>{service.model}</span><ChevronDown size={13} /></a>
        : <ConnectionBadge service={service} />}</header>
    <div className="assistant-context"><div><BookOpen size={14} /><strong>本次使用的材料</strong><span>{sources.length ? `${sources.reduce((total, source) => total + source.body.length, 0).toLocaleString()} 字` : '尚未选择'}</span></div>
      {sources.length ? <AssistantSources sources={sources} compact /> : <p>可以直接提问；出题、拆卡时请先添加学习材料。</p>}
      {sources.some(source => source.truncated) && <p className="assistant-context-warning">材料较长，本次使用前 {CONTEXT_LIMIT.toLocaleString()} 字。可选择更短的片段提高针对性。</p>}
      {embedded && <p>使用当前文本笔记，包含尚未保存的修改。视频、PDF 和图片需先提供字幕或提取文字。</p>}
    </div>
    <div className="assistant-thread" ref={thread} role="log" aria-label="与学习助教的对话" aria-live="polite" aria-busy={busy}>
      {!messages.length && <div className="assistant-welcome"><span className="assistant-welcome-icon"><Sparkles size={27} strokeWidth={1.5} /></span>
        <h2>把这一点，学明白。</h2><p>从一个疑问开始，接着做题检验，<br />再把值得记住的内容留下来。</p>
        <div className="assistant-starters">{Object.entries(ASSISTANT_TASKS).map(([key, task]) => {
          const Icon = TASK_ICONS[key];
          return <button type="button" key={key} disabled={busy} onClick={() => choose(key)}><Icon size={17} /><span>{task.label}</span><ArrowRight size={14} /></button>;
        })}</div>
      </div>}
      {messages.map(message => message.role === 'user'
        ? <div key={message.id} className="assistant-message assistant-message-user"><span>我</span><p>{message.content}</p></div>
        : <AssistantReply key={message.id} message={message} actions={actions} onFollowup={choose} />)}
      {busy && <div className="assistant-generating" role="status"><span className="assistant-avatar"><Sparkles size={15} /></span>正在结合材料思考…</div>}
    </div>
    <div className="assistant-compose-area">
      {!ready && <div className="assistant-service-notice"><span>{service.message} {service.status !== 'loading' && <a href="#/settings?section=model" className="text-link">配置模型</a>}</span><button type="button" disabled={service.status === 'loading'} onClick={reload} aria-label="重新检查模型连接"><RefreshCw size={14} /></button></div>}
      <form className="assistant-composer" onSubmit={submit}>
        <div className="assistant-task-tabs" role="group" aria-label="助教任务">{Object.entries(ASSISTANT_TASKS).map(([key, task]) =>
          <button type="button" key={key} aria-pressed={action === key} disabled={busy} onClick={() => { setAction(key); if (Object.values(DEFAULT_PROMPTS).includes(question)) setQuestion(DEFAULT_PROMPTS[key]); }}>{task.label}</button>)}</div>
        <label className="sr-only" htmlFor={embedded ? 'lesson-assistant-question' : 'assistant-question'}>向学习助教提问</label>
        <textarea id={embedded ? 'lesson-assistant-question' : 'assistant-question'} ref={input} rows={3} maxLength={4000} value={question} disabled={busy}
          placeholder={action === 'explain' ? '哪里还没理解？也可以粘贴你的解题过程…' : DEFAULT_PROMPTS[action]}
          onChange={event => setQuestion(event.target.value)}
          onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); submit(event); } }} />
        <div className="assistant-composer-footer"><span>{messages.length ? '可继续追问 · ' : ''}Ctrl / ⌘ + Enter</span>
          {busy ? <Button key="stop" variant="secondary" onClick={stop}><Square size={13} />停止生成</Button>
            : <Button key="send" type="submit" disabled={service.status === 'loading' || (action !== 'explain' && !sources.length)}><Send size={15} />{ready ? '发送' : '准备请求'}</Button>}
        </div>
      </form>
      {error && <div className="assistant-error" role="alert"><p>{error}</p>{pending && !busy && ready && <Button variant="secondary" className="button-compact" onClick={() => run(pending)}>重试这次请求</Button>}</div>}
      {notice && <p className="assistant-notice" role="status">{notice}</p>}
      {pending && !busy && <details className="assistant-manual" open={!ready}>
        <summary>复制请求 / 手动导入结果 <ChevronDown size={14} /></summary>
        <p>使用这次提交时的材料与问题。更新材料后，可重新提交以生成新请求。</p>
        <Button variant="secondary" className="button-compact" onClick={copy}><Clipboard size={14} />复制完整请求</Button>
        {copyFallback && <textarea aria-label="完整模型请求" readOnly rows={5} value={portableRequest(pending)} onFocus={event => event.target.select()} />}
        <label>粘贴模型返回的 JSON<textarea value={pasted} maxLength={160000} rows={4} placeholder='{"reply":"…","cards":[],"questions":[],"note":null}' onChange={event => setPasted(event.target.value)} /></label>
        <Button variant="secondary" className="button-compact" disabled={!pasted.trim()} onClick={importResult}>预览并继续学习</Button>
      </details>}
      {!!messages.length && <button type="button" className="assistant-reset" disabled={busy} onClick={() => { setMessages([]); setPending(null); setPasted(''); setError(''); setNotice(''); }}>开始新对话</button>}
      <p className="assistant-footnote">保存前请核对内容。对话保留在当前页面，已保存内容进入本机学习库。</p>
    </div>
  </section>;
}

export function AssistantPage({ initial, workspace, actions }) {
  const lessons = workspace.courses.flatMap(course => listLessons(course).map(entry => ({ ...entry, course })));
  const available = [
    ...lessons.filter(entry => entry.lesson.notes.trim()).map(entry => {
      const lesson = lessonRef(entry);
      return { key: `lesson:${lessonRefKey(lesson)}`, source: lessonSource(entry), lesson, category: '课程小节' };
    }),
    ...workspace.notes.filter(note => note.body.trim()).map(note => ({ key: `note:${note.id}`, source: noteSource(note), category: '知识库笔记' })),
  ];
  const initialKey = initial?.sourceKey && available.some(item => item.key === initial.sourceKey) ? initial.sourceKey
    : initial?.material ? 'custom' : available[0]?.key || 'custom';
  const [selected, setSelected] = useState(initialKey);
  const [material, setMaterial] = useState(initial?.material || '');
  const [customSubject, setCustomSubject] = useState(initial?.subject || '通用学习');
  const current = available.find(item => item.key === selected);
  const candidate = selected === 'custom' ? { title: '粘贴的学习材料', body: material, subject: customSubject } : current?.source;
  return <>
    <PageHeading title="AI 学习助教" guide="assistant">结合自己的资料提问，把理解变成练习与记忆。</PageHeading>
    <div className="assistant-workflow" aria-label="学习流程"><span><BookOpen size={15} />选择材料</span><ArrowRight size={13} /><span><MessageCircle size={15} />讲解与自测</span><ArrowRight size={13} /><span><Layers3 size={15} />保存与复习</span></div>
    <div className="assistant-page-layout">
      <aside className="assistant-material-panel panel">
        <div className="section-head"><BookOpen size={18} /><h2>学习材料</h2></div>
        <p>选择这次要讨论的内容。</p>
        <div className="study-form"><label>材料来源<select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="custom">粘贴一段材料 / 自由提问</option>
          {['课程小节', '知识库笔记'].map(category => <optgroup label={category} key={category}>
            {available.filter(item => item.category === category).map(item => <option key={item.key} value={item.key}>{item.source.title}</option>)}
          </optgroup>)}
        </select></label>
        {selected === 'custom' ? <>
          <label>学习主题<input value={customSubject} maxLength={100} onChange={event => setCustomSubject(event.target.value)} /></label>
          <label>材料内容<textarea rows={10} maxLength={100000} value={material} placeholder="粘贴笔记、字幕、教材片段或例题…" onChange={event => setMaterial(event.target.value)} /></label>
        </> : current ? <div className="assistant-material-preview"><strong>{current.source.title}</strong><p>{current.source.body.slice(0, 600)}{current.source.body.length > 600 ? '…' : ''}</p>
          <a className="text-link" href={current.source.href}>打开原始材料 <ArrowRight size={12} /></a></div> : <p>这份材料已移除，请重新选择。</p>}
        </div>
        <div className="assistant-material-hint"><Sparkles size={16} /><p>助手使用所选文本和当前对话。切换材料会开始新的对话，已保存的学习内容会保留。</p></div>
      </aside>
      <AssistantPanel key={selected} candidates={candidate ? [candidate] : []} subject={candidate?.subject || '通用学习'}
        lesson={current?.lesson} actions={actions} initialAction={initial?.action} />
    </div>
  </>;
}

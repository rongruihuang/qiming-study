import React, { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  ChevronDown, CircleHelp, Eye, FileText, Layers3, Pencil, Plus, Search, Trash2, Upload,
} from 'lucide-react';
import { Button, Empty, PageHeading } from './ui.jsx';
import { CardText, MarkdownBody, SubjectField } from './StudyFields.jsx';
import { dueCards, isWrong, matchesItem, noteContent, sameNoteContent, tagsFrom } from './library.js';
import { formatDate, makeId } from './study.js';
import { FlashSession, QuestionSession } from './Sessions.jsx';
import { SavedAssistantSources } from './Assistant.jsx';
import { DraftRecovery, DraftStorageNotice, useEditorDraft, useStoredDrafts } from './DraftRecovery.jsx';
import { pendingReviewRounds, reviewRoundHref } from './reviewRounds.js';
import { lessonHref, resolveLessonRef } from './lessonLinks.js';
import { LessonSourceLinks } from './LessonSourceLinks.jsx';

const TYPES = {
  cards: { title: '闪卡', one: '闪卡', icon: Layers3, description: '先回忆，再翻面，按掌握程度安排下次复习。' },
  notes: { title: '知识库', one: '笔记', icon: FileText, description: '用 Markdown 记录概念、例题和学习心得。' },
  questions: { title: '刷题', one: '题目', icon: CircleHelp, description: '独立作答，记录卡点，再练做错的题。' },
};
const itemTitle = item => item.title ?? item.front ?? item.prompt;

function noteValues(fields) {
  return { title: fields.title.trim(), body: fields.body, subject: fields.subject.trim(), tags: tagsFrom(fields.tags) };
}

function LibraryEditor({ type, item, currentNote, restored, subjects, defaultSubject, onSave, onCancel, onUseLatest }) {
  const [subject, setSubject] = useState(item?.subject || defaultSubject || '');
  const [choice, setChoice] = useState(item?.kind === 'choice');
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmedNote, setConfirmedNote] = useState(null);
  const { record, draft, setDraft, unavailable } = useEditorDraft('note', item?.id ?? null, restored);
  const fields = draft?.fields ?? { title: item?.title || '', body: item?.body || '', subject, tags: item?.tags.join(', ') || '' };
  const heading = useRef(null);
  const editingNote = type === 'notes' && Boolean(item);
  const removed = editingNote && !currentNote;
  const changed = editingNote && Boolean(currentNote) && !sameNoteContent(item, currentNote);
  const confirmed = sameNoteContent(confirmedNote, currentNote);
  useEffect(() => heading.current.focus(), []);

  function changeNote(key, value) {
    const base = draft ? draft.base : (item ? { ...noteContent(item), id: item.id } : null);
    setDraft({ base, fields: { ...fields, [key]: value } });
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || (changed && !confirmed)) return;
    const form = new FormData(event.currentTarget);
    const field = name => String(form.get(name) ?? '').trim();
    let values = type === 'notes' ? noteValues(fields) : { subject: subject.trim(), tags: tagsFrom(field('tags')) };
    if (!values.subject) return setError('请输入主题。');
    if (type === 'cards') {
      values = { ...values, front: field('front'), back: field('back') };
      if (!values.front || !values.back) return setError('请填写正面和背面。');
    } else if (type === 'notes') {
      if (!values.title) return setError('请输入笔记标题。');
    } else {
      const options = choice ? field('options').split('\n').map(line => line.trim()).filter(Boolean) : [];
      const correctIndex = choice ? Number(field('correct')) - 1 : null;
      if (choice && (options.length < 2 || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length)) {
        return setError('请输入至少两个选项，并填写正确选项的序号。');
      }
      values = { ...values, kind: choice ? 'choice' : 'open', options, correctIndex,
        prompt: field('prompt'), answer: choice ? options[correctIndex] : field('answer'),
        hint: field('hint'), explanation: field('explanation'),
      };
      if (!values.prompt || !values.answer) return setError('请填写题干和参考答案。');
    }
    setBusy(true);
    setError('');
    if (await onSave(removed ? null : item?.id, values, currentNote, record?.id)) setDraft(null);
    else setBusy(false);
  }

  return <section className="panel content-panel library-editor" aria-labelledby="library-editor-heading">
    <h2 ref={heading} tabIndex="-1" id="library-editor-heading" data-route-focus>{item ? '编辑' : '新建'}{TYPES[type].one}</h2>
    <form className="study-form" onSubmit={submit}>
      <div className="fields-pair">
        <SubjectField subjects={subjects} value={type === 'notes' ? fields.subject : subject} disabled={busy}
          onChange={type === 'notes' ? value => changeNote('subject', value) : setSubject} />
        <label>标签 <span className="optional">选填，用逗号分隔</span>
          {type === 'notes' ? <input name="tags" value={fields.tags} maxLength={250} readOnly={busy} onChange={event => changeNote('tags', event.target.value)} />
            : <input name="tags" defaultValue={item?.tags.join(', ')} maxLength={250} />}
        </label>
      </div>
      {type === 'cards' && <>
        <label>正面<textarea name="front" defaultValue={item?.front} rows={3} required maxLength={16000} /></label>
        <label>背面<textarea name="back" defaultValue={item?.back} rows={4} required maxLength={16000} /></label>
      </>}
      {type === 'notes' && <>
        <label>标题<input name="title" value={fields.title} onChange={event => changeNote('title', event.target.value)} required maxLength={150} readOnly={busy} /></label>
        <label>Markdown 内容<textarea name="body" value={fields.body} onChange={event => changeNote('body', event.target.value)} rows={9} maxLength={100000} readOnly={busy} /></label>
        <DraftStorageNotice unavailable={unavailable} />
        <Button variant="secondary" className="fit-button" aria-pressed={preview} onClick={() => setPreview(value => !value)}><Eye size={16} />{preview ? '收起预览' : '预览 Markdown'}</Button>
        {preview && <div className="markdown-preview"><MarkdownBody value={fields.body} /></div>}
        {removed && <p className="info-callout" role="status">原笔记已移除。当前输入可以另存为新笔记。</p>}
        {changed && <div className="info-callout">
          <p role="status">这篇笔记已更新。当前编辑内容仍保留，可以核对后合并。</p>
          <details className="recall-notes">
            <summary>查看最新保存的笔记 <ChevronDown size={16} aria-hidden="true" /></summary>
            <div className="note-conflict-preview">
              <strong>{currentNote.title}</strong>
              <div>{[currentNote.subject, ...currentNote.tags].join(' · ')}</div>
              <div>{currentNote.body || '最新正文为空。'}</div>
            </div>
          </details>
          <Button variant="secondary" disabled={busy} onClick={() => { setDraft(null); onUseLatest(); }}>采用最新笔记</Button>
          <label className="checkbox-field"><input type="checkbox" checked={confirmed} disabled={busy}
            onChange={event => setConfirmedNote(event.target.checked ? currentNote : null)} /> 已核对最新笔记，保存当前内容</label>
        </div>}
      </>}
      {type === 'questions' && <>
        <label>题型<select value={choice ? 'choice' : 'open'} onChange={event => setChoice(event.target.value === 'choice')}><option value="open">主观题</option><option value="choice">单选题</option></select></label>
        <label>题干<textarea name="prompt" defaultValue={item?.prompt} rows={3} required maxLength={16000} /></label>
        {choice ? <div className="fields-pair">
          <label>选项 <span className="optional">每行一项</span><textarea name="options" rows={4} defaultValue={item?.options.join('\n')} required maxLength={10000} /></label>
          <label>正确选项序号<input name="correct" type="number" min={1} defaultValue={item?.correctIndex != null ? item.correctIndex + 1 : ''} required /></label>
        </div> : <label>参考答案<textarea name="answer" defaultValue={item?.answer} rows={3} required maxLength={16000} /></label>}
        <label>提示 <span className="optional">选填</span><textarea name="hint" defaultValue={item?.hint} rows={2} maxLength={8000} /></label>
        <label>解析 <span className="optional">选填</span><textarea name="explanation" defaultValue={item?.explanation} rows={3} maxLength={16000} /></label>
      </>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="study-actions end">
        <Button variant="secondary" disabled={busy} onClick={onCancel}>{record ? '关闭编辑' : '取消'}</Button>
        <Button type="submit" disabled={busy || (changed && !confirmed)}>{removed ? '另存为新笔记' : `保存${TYPES[type].one}`}</Button>
      </div>
    </form>
  </section>;
}

export function LibraryPage({ type, path, startWrong, startSession, roundId, noteLink, initialFilters, workspace, today, actions }) {
  const config = TYPES[type];
  const Icon = config.icon;
  const linkedTitle = noteLink?.get('q') || '';
  const linkedId = noteLink?.get('id');
  const wrongFilter = initialFilters.get('wrong');
  const [search, setSearch] = useState(linkedTitle || initialFilters.get('search') || '');
  const [subject, setSubject] = useState(initialFilters.get('subject') || '');
  const [wrongOnly, setWrongOnly] = useState(type === 'questions' && (wrongFilter === null ? startWrong : wrongFilter === '1'));
  const createFromHome = type === 'notes' && initialFilters.get('new') === '1';
  const [editing, setEditing] = useState(() => createFromHome ? { item: null, restored: null, key: makeId() } : null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const items = workspace[type];
  const noteDrafts = useStoredDrafts(type === 'notes' && !editing ? 'note' : null);
  const currentNote = type === 'notes' && editing?.item
    ? items.find(item => item.id === editing.item.id) : undefined;
  const [quickQuestionId, setQuickQuestionId] = useState(null);
  const [starting, setStarting] = useState(startSession);
  const round = workspace.reviewRounds?.find(item => item.id === roundId && item.path === path && item.type === type);
  const visible = items.filter(item => matchesItem(item, search, subject) && (!wrongOnly || isWrong(item)));
  const due = type === 'cards' ? dueCards(visible, today) : [];
  const pending = pendingReviewRounds(workspace, type, today);
  const ready = type === 'cards' ? due : visible;

  async function beginRound() {
    setStarting(true);
    const filters = new URLSearchParams();
    if (search) filters.set('search', search);
    if (subject) filters.set('subject', subject);
    if (type === 'questions' && wrongOnly !== startWrong) filters.set('wrong', wrongOnly ? '1' : '0');
    await actions.startReviewRound({
      type, path, wrongOnly, scope: JSON.stringify([path, search.trim(), subject, wrongOnly]),
      returnSearch: filters.size ? `?${filters}` : '',
      ids: ready.map(item => item.id),
      label: [type === 'cards' ? '闪卡复习' : wrongOnly ? '错题重练' : '题目练习', subject, search.trim()].filter(Boolean).join(' · '),
    });
    setStarting(false);
  }
  const startFromLink = useEffectEvent(beginRound);
  useEffect(() => { if (startSession && !roundId) void startFromLink(); }, [startSession, roundId]);

  function beginEditing(item = null, restored = null) {
    setEditing({ item, restored, key: makeId() });
  }

  function closeEditor() {
    setEditing(null);
    if (createFromHome && window.location.hash === '#/notes?new=1') window.location.replace('#/notes');
  }

  if (round) {
    const lesson = resolveLessonRef(workspace.courses, round.lesson);
    const onExit = () => { window.location.hash = lesson ? lessonHref(lesson) : path + (round.returnSearch ?? ''); };
    const returnLabel = lesson ? '返回小节' : undefined;
    const onSubmit = (id, values, draftVersion) => actions.submitReviewRound(round, id, values, draftVersion);
    return type === 'cards'
      ? <FlashSession round={round} cards={items} courses={workspace.courses} today={today} onExit={onExit} returnLabel={returnLabel} onRate={onSubmit} />
      : <QuestionSession round={round} questions={items} courses={workspace.courses} today={today} onExit={onExit}
        returnLabel={returnLabel} onRecord={onSubmit} onDraft={actions.saveDraft} />;
  }
  if (quickQuestionId) return <QuestionSession questionId={quickQuestionId} questions={items} courses={workspace.courses}
    onExit={() => setQuickQuestionId(null)} onRecord={actions.recordQuestion} onDraft={actions.saveDraft} />;

  const titleMatches = linkedTitle ? items.filter(item => item.title === linkedTitle) : [];
  const sourceId = linkedId || (titleMatches.length === 1 ? titleMatches[0].id : null);
  const subjects = [...new Set(items.map(item => item.subject).concat(subject ? [subject] : []))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const backlog = type === 'questions' ? items.filter(isWrong).length : 0;
  const recoverable = type === 'notes' && !editing ? noteDrafts.filter(record => {
    const saved = items.find(item => item.id === record.target || item.id === record.id);
    return !sameNoteContent(saved, noteValues(record.data.fields));
  }) : [];

  return <>
    <PageHeading title={config.title} guide={type} actions={<div className="study-actions">
      {type === 'notes' && <a className="button button-secondary" href="#/import?target=notes"><Upload size={17} aria-hidden="true" /> 导入文件</a>}
      <Button onClick={() => beginEditing()}><Plus size={17} /> 新建{config.one}</Button>
    </div>}>{config.description}</PageHeading>
    {roundId && <p className="info-callout" role="status">这轮学习已结束或当前浏览器中没有这条队列。</p>}
    {pending.length > 0 && <section className="panel content-panel" aria-label="未完成的学习轮次">
      <div className="study-actions">
        {pending.map(item => <a key={item.id} className="button button-secondary" href={reviewRoundHref(item)}>继续{item.label}</a>)}
      </div>
    </section>}
    {!editing && <DraftRecovery records={recoverable} onRestore={record => beginEditing(record.data.base, record)} />}
    {editing && <LibraryEditor key={editing.key} type={type} item={editing.item} currentNote={currentNote}
      restored={editing.restored} defaultSubject={subject} subjects={subjects} onCancel={closeEditor}
      onUseLatest={() => beginEditing(currentNote)}
      onSave={async (id, values, base, createId) => {
        const saved = await actions.saveEntity(type, id, values, base, createId);
        if (saved) {
          if (createFromHome) closeEditor();
          else setEditing(current => current?.key === editing.key ? null : current);
          setPendingDelete(null);
        }
        return saved;
      }} />}
    {type !== 'notes' && <section className="panel library-banner">
      <span className="library-icon"><Icon size={24} /></span>
      <div className="row-copy">
        <h2>{type === 'cards' ? `${due.length} 张待复习` : wrongOnly ? `${visible.length} 道待再练` : `${visible.length} 道可练习`}</h2>
        <span>{type === 'cards' ? '按到期时间复习' : '作答记录会更新到学习计划'}</span>
      </div>
      <Button disabled={starting || !ready.length} onClick={beginRound}>
        {starting ? '正在准备…' : type === 'cards' ? '开始复习' : wrongOnly ? '重练错题' : '开始练习'}
      </Button>
    </section>}
    <section className="panel content-panel" aria-label={`${config.title}列表`}>
      <div className="library-filters">
        <label className="search-field"><Search size={17} aria-hidden="true" /><span className="sr-only">搜索{config.title}</span>
          <input type="search" placeholder={`搜索${config.title}或标签`} value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <label className="select-field"><span className="sr-only">筛选主题</span>
          <select value={subject} onChange={event => setSubject(event.target.value)}>
            <option value="">全部主题</option>{subjects.map(value => <option value={value} key={value}>{value}</option>)}
          </select><ChevronDown size={16} aria-hidden="true" />
        </label>
        {type === 'questions' && <Button variant={wrongOnly ? 'soft' : 'secondary'} aria-pressed={wrongOnly} onClick={() => setWrongOnly(value => !value)}>错题本 · {backlog}</Button>}
      </div>
      {visible.length === 0 ? <Empty icon={Icon} title={items.length ? '没有符合条件的记录' : `还没有${config.one}`}>
        {items.length ? '调整搜索条件，或切换主题。' : '可以手动新建，也可以批量导入。'}
      </Empty> : <div className="library-list">
        {visible.map(item => <article className="library-item" key={item.id}
          data-note-source={item.id === sourceId ? '' : undefined} tabIndex={item.id === sourceId ? -1 : undefined}>
          <div className="library-item-heading">
            <div className="row-copy">
              <h2>{itemTitle(item).replace(/\[\[anki-media:\d+\]\]/g, '［媒体］')}</h2>
              <span>{item.subject}{item.tags.length ? ` · ${item.tags.join('、')}` : ''}</span>
            </div>
            {type === 'cards' && <span className={`pill ${item.dueOn <= today ? 'pill-purple' : 'pill-neutral'}`}>{item.dueOn <= today ? '待复习' : formatDate(item.dueOn)}</span>}
            {type === 'questions' && isWrong(item) && <span className="pill pill-warm">待再练</span>}
            <button className="icon-button" type="button" aria-label={`编辑${itemTitle(item)}`} onClick={() => beginEditing(item)}><Pencil size={17} /></button>
            <button className="icon-button" type="button" aria-label={`删除${itemTitle(item)}`} onClick={() => setPendingDelete(item.id)}><Trash2 size={17} /></button>
          </div>
          {pendingDelete === item.id && <div className="delete-confirm">
            <span>删除这条记录及其学习进度？</span>
            <Button variant="secondary" onClick={() => setPendingDelete(null)}>取消</Button>
            <Button variant="danger" onClick={async () => { if (await actions.removeEntity(type, item.id)) setPendingDelete(null); }}>确认删除</Button>
          </div>}
          {type !== 'notes' && <LessonSourceLinks item={item} courses={workspace.courses} />}
          <SavedAssistantSources provenance={item.provenance} includeLessons={type === 'notes'} />
          {type === 'notes' ? <details open={item.id === sourceId || undefined}>
            <summary>打开笔记 <ChevronDown size={15} /></summary>
            <MarkdownBody value={item.body} />
            <div className="study-actions">
              <Button variant="soft" onClick={() => actions.transferFromNote(item)}>拆成闪卡</Button>
              <Button variant="secondary" onClick={() => actions.assist(item.body, 'explain', { sourceKey: `note:${item.id}`, subject: item.subject })}>问问学习助教</Button>
            </div>
          </details> : type === 'cards' ? <details>
            <summary>预览正反面 <ChevronDown size={15} /></summary>
            <div className="preview-sides"><CardText value={item.front} media={item.media} /><CardText value={item.back} media={item.media} /></div>
          </details> : <div className="question-row-actions">
            <span className="small-muted">{item.kind === 'choice' ? '单选题' : '主观题'} · 已练 {item.attempts.length} 次</span>
            {isWrong(item) && item.attempts.at(-1).reason && <span className="question-reason">错因 {item.attempts.at(-1).reason}</span>}
            <Button variant="secondary" className="button-compact" onClick={() => setQuickQuestionId(item.id)}>做这道题</Button>
          </div>}
        </article>)}
      </div>}
    </section>
    <a className="text-link" href="#/import">批量导入学习材料</a>
  </>;
}

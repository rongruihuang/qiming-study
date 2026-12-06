import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck, Check, ChevronDown, Download, Flag, Pencil, Plus, Upload } from 'lucide-react';
import { Button, DateChip, Empty, PageHeading } from './ui.jsx';
import { SubjectField } from './StudyFields.jsx';
import { formatDate, localDate } from './study.js';
import { isTaskDue, streak } from './library.js';
import { exportCards, summarizeWorkspaceMerge } from './transfer.js';
import { findWorkspaceMergeConflicts } from './backupConflicts.js';
import { BackupExportError, prepareWorkspaceBackup, readWorkspaceBackup } from './workspaceBackup.js';
import { hasProfileRestorePoint, loadProfile, subscribeWorkspace } from './storage.js';
import { AssistantServiceSettings } from './AssistantSettings.jsx';

function download(name, type, contents) {
  downloadBlob(name, new Blob([contents], { type }));
}

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function TaskEditor({ item, today, onCancel, onSave }) {
  const [subject, setSubject] = useState(item?.subject || '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const title = values.get('title').trim();
    const dueOn = values.get('due');
    if (!title || !subject.trim() || !dueOn) return setError('请输入计划、主题和日期。');
    setSaving(true);
    if (!(await onSave({ title, subject: subject.trim(), dueOn }))) {
      setSaving(false);
      setError('保存失败，请重试。');
    }
  }
  return <form className="study-form task-editor" onSubmit={submit}>
    <label>计划名称<input name="title" required defaultValue={item?.title} placeholder="例如 做完导数章节的 5 道习题" maxLength={150} /></label>
    <div className="fields-pair">
      <SubjectField subjects={[]} value={subject} onChange={setSubject} />
      <label>计划日期<input name="due" type="date" defaultValue={item?.dueOn || today} required /></label>
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="study-actions end"><Button variant="secondary" onClick={onCancel}>取消</Button><Button type="submit" disabled={saving}>保存计划</Button></div>
  </form>;
}

export function GoalMetrics({ workspace, today }) {
  const activity = workspace.activity[today] || { cards: 0, questions: 0 };
  return <div className="goal-metrics">
    {[
      { label: '复习闪卡', value: activity.cards, target: workspace.settings.cardGoal },
      { label: '练习题目', value: activity.questions, target: workspace.settings.questionGoal },
    ].map(item => <div className="goal-metric" key={item.label}>
      <div><span>{item.label}</span><strong>{item.value} / {item.target}</strong></div>
      <progress className="progress-track" aria-label={item.label} max={item.target} value={item.value} />
    </div>)}
  </div>;
}

export function PlanPage({ workspace, today, actions, dueOnly }) {
  const [editor, setEditor] = useState(null);
  const [removeId, setRemoveId] = useState(null);
  const checked = workspace.checkIns.includes(today);
  const tasks = workspace.tasks.filter(task => !dueOnly || isTaskDue(task, today))
    .sort((a, b) => Number(Boolean(a.completedOn)) - Number(Boolean(b.completedOn)) || a.dueOn.localeCompare(b.dueOn));
  const days = Array.from({ length: 7 }, (_, index) => localDate(new Date(), index - 6));
  return <>
    <PageHeading title="学习计划" guide="plan" actions={<DateChip date={today} />}>
      {dueOnly ? '处理今天到期和已逾期的学习任务。' : '追踪每日目标，按日期完成学习任务。'}
    </PageHeading>
    {!dueOnly && <div className="today-grid plan-grid">
      <section className="panel content-panel">
        <div className="section-head"><Flag size={22} /><h2>今日目标</h2></div>
        <GoalMetrics workspace={workspace} today={today} />
        <a className="text-link" href="#/settings">调整每日目标</a>
      </section>
      <section className="panel content-panel">
        <div className="section-head"><CalendarCheck size={22} /><h2>学习打卡</h2></div>
        <p className="plan-streak">连续 <strong>{streak(workspace.checkIns)}</strong> 天</p>
        <div className="week-strip" aria-label="最近七天的打卡">
          {days.map(day => <div className={workspace.checkIns.includes(day) ? 'day checked' : 'day'} key={day}
            aria-label={`${formatDate(day)}，${workspace.checkIns.includes(day) ? '已打卡' : '未打卡'}`}>
            <span>{day.slice(-2)}</span>{workspace.checkIns.includes(day) && <Check size={13} />}
          </div>)}
        </div>
        <Button disabled={checked} onClick={actions.checkIn}>{checked ? '今天已打卡' : '今天打卡'}</Button>
      </section>
    </div>}
    <section className="panel content-panel" aria-labelledby="tasks-heading">
      <div className="section-head"><h2 id="tasks-heading">学习任务</h2><Button className="section-action" onClick={() => setEditor({})}><Plus size={16} /> 新建计划</Button></div>
      <div className="segmented" role="group" aria-label="筛选学习任务">
        <a className={`button button-${dueOnly ? 'secondary' : 'soft'}`} aria-current={dueOnly ? undefined : 'page'} href="#/plan">全部任务</a>
        <a className={`button button-${dueOnly ? 'soft' : 'secondary'}`} aria-current={dueOnly ? 'page' : undefined} href="#/plan?tasks=due">到期任务</a>
      </div>
      {editor && <TaskEditor key={editor.id || 'new'} item={editor} today={today} onCancel={() => setEditor(null)}
        onSave={async values => {
          const ok = await actions.saveEntity('tasks', editor.id, values);
          if (ok) setEditor(null);
          return ok;
        }} />}
      {tasks.length ? <div className="library-list">
        {tasks.map(item => <article className="plan-task" key={item.id}>
          <label className="task-check"><input type="checkbox" checked={Boolean(item.completedOn)} onChange={() => actions.toggleTask(item.id)} />
            <span><strong>{item.title}</strong><small>{item.subject} · {formatDate(item.dueOn)}</small></span></label>
          {item.completedOn ? <span className="pill pill-green">已完成</span> : item.dueOn < today && <span className="pill pill-warm">逾期</span>}
          {removeId === item.id ? <>
            <Button variant="secondary" className="button-compact" onClick={() => setRemoveId(null)}>取消</Button>
            <Button variant="danger" className="button-compact" onClick={async () => { if (await actions.removeEntity('tasks', item.id)) setRemoveId(null); }}>确认删除</Button>
          </> : <>
            <button className="icon-button" type="button" aria-label={`编辑${item.title}`} onClick={() => setEditor(item)}><Pencil size={16} /></button>
            <Button variant="quiet" className="button-compact" aria-label={`删除${item.title}`} onClick={() => setRemoveId(item.id)}>删除</Button>
          </>}
        </article>)}
      </div> : dueOnly ? <Empty icon={Flag} title="当前没有到期任务" />
        : <Empty icon={Flag} title="还没有学习任务">添加一件想完成的事，并定下日期。</Empty>}
    </section>
  </>;
}

const backupCollections = {
  courses: '课程',
  cards: '闪卡',
  notes: '笔记',
  questions: '题目',
  tasks: '计划',
};

function BackupMergeSummary({ summary, preview = false }) {
  const rows = Object.entries(backupCollections);
  const added = rows.reduce((count, [type]) => count + summary[type].added, 0);
  const kept = rows.reduce((count, [type]) => count + summary[type].kept, 0);
  const addedByType = rows.filter(([type]) => summary[type].added > 0)
    .map(([type, label]) => `${label} ${summary[type].added}`);
  return <div className="info-callout">
    <p>{preview ? '预计新增' : '实际新增'} {added} 项，保留本机同 ID 记录 {kept} 项。</p>
    {addedByType.length > 0 && <p>{addedByType.join(' · ')}</p>}
    {preview && <p>同 ID 课程保留本机的整门内容。打卡和每日学习统计也会合并。</p>}
  </div>;
}

function excerpt(value, offset = 0) {
  if (!value) return '';
  const end = offset + 220;
  return `${offset ? '…' : ''}${value.slice(offset, end)}${end < value.length ? '…' : ''}`;
}

function conflictHeading(type, item) {
  if (type === 'cards') return item.front;
  if (type === 'questions') return item.prompt;
  return item.title;
}

function conflictText(type, item) {
  if (type === 'notes') return item.body;
  if (type === 'cards') return item.back;
  if (type === 'questions') return item.answer;
  return '';
}

function BackupConflictSide({ label, type, item, offset }) {
  const body = conflictText(type, item);
  const tags = ['notes', 'cards', 'questions'].includes(type) ? item.tags : [];
  return <div className="backup-conflict-side">
    <strong>{label}</strong>
    <div>{excerpt(conflictHeading(type, item))}</div>
    {type === 'courses' ? <small>{item.chapters.length} 章 · {item.chapters.reduce((total, chapter) => total + chapter.lessons.length, 0)} 节
      {item.chapters.length > 0 && <> · {excerpt(item.chapters.map(chapter => chapter.title).join('、'))}</>}</small>
      : <small>{[item.subject, ...tags, item.dueOn].filter(Boolean).join(' · ')}</small>}
    {body && <div className="backup-conflict-text">{excerpt(body, offset)}</div>}
  </div>;
}

function BackupConflictList({ conflicts }) {
  const [limit, setLimit] = useState(20);
  if (!conflicts.length) return null;
  return <details className="recall-notes backup-conflicts">
    <summary>查看同 ID 差异（{conflicts.length}）</summary>
    <p>合并时，这些记录会保留本机版本。</p>
    {conflicts.slice(0, limit).map(({ type, local, backup, fields, lessons }) => {
      const left = conflictText(type, local);
      const right = conflictText(type, backup);
      let start = 0;
      if (left !== right) {
        while (start < left.length && start < right.length && left[start] === right[start]) start += 1;
      }
      const offset = Math.max(0, start - 60);
      return <details className="backup-conflict" key={`${type}:${backup.id}`}>
        <summary>{backupCollections[type]} · {excerpt(conflictHeading(type, backup))}</summary>
        <p>差异项 · {fields.join('、')}</p>
        <div className="fields-pair">
          <BackupConflictSide label="本机" type={type} item={local} offset={offset} />
          <BackupConflictSide label="备份" type={type} item={backup} offset={offset} />
        </div>
        {lessons?.length > 0 && <ul>{lessons.map(lesson => <li key={lesson.id}>
          {lesson.chapter} · {lesson.title} · {lesson.fields.join('、')}
        </li>)}</ul>}
      </details>;
    })}
    {conflicts.length > limit && <Button variant="secondary" className="button-compact"
      onClick={() => setLimit(value => value + 20)}>显示更多差异</Button>}
  </details>;
}

export function SettingsPage({ workspace, actions, focusModel = false }) {
  const modelSection = useRef(null);
  useEffect(() => {
    if (!focusModel) return;
    const frame = requestAnimationFrame(() => {
      modelSection.current?.scrollIntoView({ block: 'start' });
      modelSection.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusModel]);
  const [status, setStatus] = useState(null);
  const [backup, setBackup] = useState(null);
  const [mode, setMode] = useState('merge');
  const [confirmed, setConfirmed] = useState(false);
  const [hasRestorePoint, setHasRestorePoint] = useState(false);
  const [confirmPoint, setConfirmPoint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [comparison, setComparison] = useState(null);
  const [compareAttempt, setCompareAttempt] = useState(0);
  const saved = workspace.settings;
  const mergePreview = useMemo(() => backup && mode === 'merge' ? summarizeWorkspaceMerge(workspace, backup.workspace) : null,
    [backup, mode, workspace]);
  const mergeCheck = comparison?.backup === backup && comparison?.workspace === workspace ? comparison : null;

  useEffect(() => {
    if (!backup || mode !== 'merge') return;
    const controller = new AbortController();
    const state = { backup, workspace };
    findWorkspaceMergeConflicts(workspace, backup.workspace, { signal: controller.signal }).then(conflicts => {
      if (!controller.signal.aborted) setComparison({ ...state, conflicts });
    }).catch(() => {
      if (!controller.signal.aborted) setComparison({ ...state, failed: true });
    });
    return () => controller.abort();
  }, [backup, compareAttempt, mode, workspace]);

  useEffect(() => {
    let active = true;
    const refresh = () => hasProfileRestorePoint().then(exists => {
      if (active) setHasRestorePoint(exists);
    }).catch(() => {
      if (active) setHasRestorePoint(false);
    });
    const unsubscribe = subscribeWorkspace(refresh);
    void refresh();
    return () => { active = false; unsubscribe(); };
  }, []);

  async function saveSettings(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = form.get('name').trim();
    if (!name) return setStatus({ error: true, label: '请输入学习空间名称。' });
    if (await actions.saveSettings({
      name, cardGoal: Number(form.get('cardGoal')), questionGoal: Number(form.get('questionGoal')),
      ocrLanguage: form.get('ocrLanguage'),
    })) setStatus({ label: '设置已保存。' });
  }

  async function readBackup(event) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    setStatus(null);
    setBackup(null);
    setConfirmed(false);
    setConfirmPoint(false);
    setMode('merge');
    setBusy(true);
    try {
      setBackup({ name: file.name, workspace: await readWorkspaceBackup(file) });
    } catch (error) {
      setStatus({ error: true, label: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function exportBackup() {
    setExporting(true);
    setStatus(null);
    try {
      const latest = await loadProfile().catch(() => {
        throw new BackupExportError('无法读取当前学习记录，未生成备份。');
      });
      const { extension, data } = await prepareWorkspaceBackup(latest);
      downloadBlob(`启明备份-${stamp}.${extension}`, data);
    } catch (error) {
      setStatus({ error: true, label: error instanceof BackupExportError ? error.message : '无法打包完整备份，请重试。' });
    } finally {
      setExporting(false);
    }
  }

  async function restore() {
    if (mode === 'merge' && !mergeCheck?.conflicts) return;
    setBusy(true);
    const result = await actions.restore(backup.workspace, mode);
    if (result) {
      setBackup(null);
      if (mode === 'replace') setHasRestorePoint(true);
      setStatus({ label: mode === 'merge' ? '备份已合并。' : '备份已恢复。', summary: result.summary });
    }
    setBusy(false);
  }

  async function restorePrevious() {
    setBusy(true);
    setStatus(null);
    if (await actions.restorePrevious()) {
      setConfirmPoint(false);
      setStatus({ label: '已切换到恢复点。切换前的学习空间已保留为新的恢复点。' });
    }
    setBusy(false);
  }

  const stamp = localDate();
  return <>
    <PageHeading title="设置" guide="settings">管理每日目标、OCR 语言和本地学习数据。</PageHeading>
    {status && <p className={status.error ? 'inline-error' : 'inline-success'} role={status.error ? 'alert' : 'status'}>{status.label}</p>}
    {status?.summary && <BackupMergeSummary summary={status.summary} />}
    <section className="panel content-panel">
      <h2>学习偏好</h2>
      <form className="study-form" key={JSON.stringify(saved)} onSubmit={saveSettings}>
        <label>学习空间名称<input name="name" required maxLength={60} defaultValue={saved.name} /></label>
        <div className="fields-pair">
          <label>每天复习的闪卡数<input name="cardGoal" type="number" min={1} max={999} required defaultValue={saved.cardGoal} /></label>
          <label>每天练习的题目数<input name="questionGoal" type="number" min={1} max={999} required defaultValue={saved.questionGoal} /></label>
        </div>
        <label>默认 OCR 语言<select name="ocrLanguage" defaultValue={saved.ocrLanguage}>
          <option value="chi_sim+eng">简体中文和英语</option><option value="chi_sim">简体中文</option><option value="eng">英语</option>
        </select></label>
        <Button type="submit" className="fit-button">保存设置</Button>
      </form>
    </section>
    <section className="panel content-panel" aria-labelledby="backup-heading">
      <div className="section-head"><Download size={22} /><h2 id="backup-heading">导出与恢复</h2></div>
      <p className="section-description">完整备份包含学习记录和设置。课程有本地附件时，备份会打包为 ZIP。</p>
      <div className="study-actions">
        <Button disabled={exporting} onClick={exportBackup}>{exporting ? '打包中…' : '导出完整备份'}</Button>
        <Button variant="secondary" disabled={!workspace.cards.length}
          onClick={() => download(`启明闪卡-${stamp}.csv`, 'text/csv;charset=utf-8', exportCards(workspace.cards))}>导出闪卡 CSV</Button>
        <Button variant="secondary" disabled={!workspace.notes.length}
          onClick={() => download(`启明笔记-${stamp}.md`, 'text/markdown;charset=utf-8',
            workspace.notes.map(note => `# ${note.title}\n\n主题 ${note.subject}\n\n${note.body}`).join('\n\n---\n\n'))}>导出 Markdown 笔记</Button>
      </div>
      <label className="backup-upload"><Upload size={18} aria-hidden="true" /> 选择备份 JSON 或 ZIP<input type="file" accept=".json,.zip,application/json,application/zip" disabled={busy} onChange={readBackup} /></label>
      {backup && <div className="backup-confirm">
        <strong>{backup.name}</strong>
        <p>{backup.workspace.courses.length} 门课程 · {backup.workspace.cards.length} 张闪卡 · {backup.workspace.notes.length} 篇笔记 · {backup.workspace.questions.length} 道题</p>
        <label className="select-field"><span className="sr-only">恢复方式</span><select value={mode} disabled={busy} onChange={event => { setMode(event.target.value); setConfirmed(false); }}>
          <option value="merge">合并，保留现有同 ID 记录</option><option value="replace">恢复备份并替换当前数据</option>
        </select><ChevronDown size={16} /></label>
        {mergePreview && <BackupMergeSummary summary={mergePreview} preview />}
        {mergePreview && (!mergeCheck
          ? <p className="small-muted" role="status">正在核对同 ID 记录…</p>
          : mergeCheck.failed
            ? <div className="inline-error" role="alert">暂时无法核对备份差异。
              <Button variant="secondary" className="button-compact" onClick={() => {
                setComparison(null);
                setCompareAttempt(value => value + 1);
              }}>重试核对</Button>
            </div>
            : <BackupConflictList conflicts={mergeCheck.conflicts} />)}
        {mode === 'replace' && <label className="checkbox-field"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> 确认用此备份替换当前数据和设置</label>}
        <div className="study-actions">
          <Button variant="secondary" onClick={() => setBackup(null)} disabled={busy}>取消</Button>
          <Button variant={mode === 'replace' ? 'danger' : 'primary'} onClick={restore}
            disabled={busy || (mode === 'replace' ? !confirmed : !mergeCheck?.conflicts)}>确认恢复</Button>
        </div>
      </div>}
      {!backup && hasRestorePoint && <div className="backup-confirm">
        <strong>本机恢复点</strong>
        <p>当前浏览器会保留最近一次替换或切换前的学习空间。切换时，当前数据将保留为新的恢复点。</p>
        <div className="study-actions">
          {confirmPoint ? <>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirmPoint(false)}>取消切换</Button>
            <Button variant="danger" disabled={busy} onClick={restorePrevious}>确认切换到恢复点</Button>
          </> : <Button variant="secondary" disabled={busy} onClick={() => setConfirmPoint(true)}>切换到恢复点</Button>}
        </div>
      </div>}
    </section>
    <section ref={modelSection} tabIndex={-1} aria-label="学习助教模型设置" className="panel content-panel assistant-model-settings">
      <AssistantServiceSettings />
    </section>
  </>;
}

import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, Trash2, Upload, X } from 'lucide-react';
import { Button, PageHeading } from './ui.jsx';
import { FileSelection } from './CourseMedia.jsx';
import { parseBilibiliVideo } from './bilibili.js';
import { prepareCourseImportEntry } from './courseMaterials.js';
import { listLessons, makeId, MATERIAL_LIMIT } from './study.js';

const newDraft = () => ({ id: makeId(), title: '', video: '', minutes: '', notes: '', files: [], series: null });

function DraftLesson({ draft, index, onChange, onRemove, onLoadSeries }) {
  const series = draft.series;
  const selected = series?.data?.episodes[series.data.selectedPage - 1];
  const helpId = `series-help-${draft.id}`;
  return <fieldset className="panel content-panel import-lesson">
    <legend className="sr-only">第 {index + 1} 个小节</legend>
    <div className="section-head">
      <h2>小节 {index + 1}</h2>
      {onRemove && <Button variant="quiet" className="section-action button-compact" onClick={onRemove}><Trash2 size={15} aria-hidden="true" /> 移除小节</Button>}
    </div>
    <div className="study-form import-lesson-fields">
      <label>小节名称<input required={!selected} maxLength={100} placeholder={selected?.title} value={draft.title} onChange={event => onChange({ title: event.target.value })} /></label>
      <div className="fields-pair">
        <label>视频链接 <span className="optional">选填</span><input type="url" maxLength={2048} placeholder="https://" value={draft.video} onChange={event => onChange({ video: event.target.value, series: null })} /></label>
        <label>视频时长（分钟） <span className="optional">选填</span><input type="number" min={1} max={10000} value={draft.minutes} placeholder={selected?.minutes ?? undefined} onChange={event => onChange({ minutes: event.target.value })} /></label>
      </div>
      <div className="video-series-option">
        <label className="video-series-check"><input type="checkbox" checked={Boolean(series)}
          disabled={!parseBilibiliVideo(draft.video.trim())} aria-describedby={helpId}
          onChange={event => event.target.checked ? onLoadSeries() : onChange({ series: null })} />补全视频选集</label>
        <p id={helpId} className="small-muted">支持 B 站视频选集。勾选后按原顺序导入全部分集。</p>
        {series && <div className="video-series-status">
          <p role="status">{series.data
            ? `已找到 ${series.data.episodes.length} 集 · ${series.data.title}${selected ? ` · 当前链接为第 ${selected.page} 集` : ''}`
            : series.error || '正在读取 B 站选集…'}</p>
          {series.error && <Button variant="secondary" className="button-compact" onClick={onLoadSeries}>重试</Button>}
        </div>}
      </div>
      <label>学习笔记 <span className="optional">选填</span><textarea rows={4} maxLength={MATERIAL_LIMIT} value={draft.notes} onChange={event => onChange({ notes: event.target.value })} /></label>
      <FileSelection files={draft.files} onChange={files => onChange({
        files,
        title: draft.title || (!selected && files[0]?.name.replace(/\.[^.]+$/, '').slice(0, 100)) || '',
      })} />
    </div>
  </fieldset>;
}

export function CourseImportPage({ courses, onImport }) {
  const [courseId, setCourseId] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [chapterTitle, setChapterTitle] = useState('课程资料');
  const [drafts, setDrafts] = useState(() => [newDraft()]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const target = courses.find(course => course.id === courseId);
  const missingCourse = Boolean(courseId && !target);
  const missingChapter = Boolean(chapterId && target && !target.chapters.some(chapter => chapter.id === chapterId));
  const suggestedTitle = drafts.find(draft => draft.series?.data)?.series.data.title;
  const seriesPending = drafts.some(draft => draft.series && !draft.series.data);

  function updateDraft(id, changes) {
    setDrafts(items => items.map(draft => draft.id === id ? { ...draft, ...changes } : draft));
  }

  async function loadSeries(draft) {
    const request = Symbol();
    updateDraft(draft.id, { series: { request } });
    const defaultError = '暂时无法读取选集，请重试或取消勾选。';
    let result;
    try {
      const params = new URLSearchParams({ url: draft.video.trim() });
      const response = await fetch(`/api/video-series?${params}`, { signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      result = response.ok ? { data } : { error: data.error || defaultError };
    } catch {
      result = { error: defaultError };
    }
    setDrafts(items => items.map(item => item.id === draft.id && item.series?.request === request
      ? { ...item, series: { request, ...result } } : item));
  }

  async function submit(event) {
    event.preventDefault();
    if (saving || seriesPending || missingCourse || missingChapter) return;
    setError('');
    const name = courseTitle.trim() || suggestedTitle;
    if ((!courseId && !name) || (!chapterId && !chapterTitle.trim())) {
      setError('请填写课程名称和章节名称。');
      return;
    }
    setSaving(true);
    try {
      const entries = [];
      for (const draft of drafts) entries.push(await prepareCourseImportEntry(draft));
      const saved = await onImport({ courseId, courseTitle: name, chapterId, chapterTitle: chapterTitle.trim() }, entries);
      if (!saved) setError('导入失败，已保留输入。请检查目标课程和可用存储空间后重试。');
    } catch (error) {
      setError(error.message || '无法读取选定的学习资料。');
    } finally {
      setSaving(false);
    }
  }

  return <>
    <a className="back-link" href="#/courses">返回课程目录</a>
    <PageHeading title="导入课程" guide="courseImport">可添加 B 站、YouTube、Vimeo 链接、视频文件直链和本地资料。</PageHeading>
    <form className="course-import-form" onSubmit={submit}>
      <fieldset className="course-import-fields" disabled={saving}>
        <legend className="sr-only">课程资料</legend>
        <section className="panel content-panel" aria-labelledby="import-course-location">
          <div className="section-head"><h2 id="import-course-location">导入位置</h2></div>
          <div className="study-form">
            <label>导入到<span className="select-field"><select value={courseId} onChange={event => { setCourseId(event.target.value); setChapterId(''); }}>
              <option value="">新建课程</option>
              {missingCourse && <option value={courseId} disabled>原课程已移除</option>}
              {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
            </select><ChevronDown size={16} aria-hidden="true" /></span></label>
            <div className="fields-pair">
              {!courseId && <label>课程名称<input required={!suggestedTitle} maxLength={100} placeholder={suggestedTitle} value={courseTitle} onChange={event => setCourseTitle(event.target.value)} /></label>}
              {Boolean(target && (target.chapters.length || missingChapter)) && <label>导入章节<span className="select-field"><select value={chapterId} onChange={event => setChapterId(event.target.value)}>
                <option value="">新建章节</option>
                {missingChapter && <option value={chapterId} disabled>原章节已移除</option>}
                {target.chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}
              </select><ChevronDown size={16} aria-hidden="true" /></span></label>}
              {!chapterId && <label>章节名称<input required maxLength={100} value={chapterTitle} onChange={event => setChapterTitle(event.target.value)} /></label>}
            </div>
          </div>
          {(missingCourse || missingChapter) && <p className="inline-error" role="alert">导入位置已变更，请重新选择。已填写的学习资料仍在。</p>}
        </section>
        {drafts.map((draft, index) => <DraftLesson key={draft.id} draft={draft} index={index} onChange={changes => updateDraft(draft.id, changes)}
          onLoadSeries={() => loadSeries(draft)} onRemove={drafts.length > 1 ? () => setDrafts(items => items.filter(item => item.id !== draft.id)) : undefined} />)}
        <Button variant="secondary" onClick={() => setDrafts(items => [...items, newDraft()])}><Plus size={17} aria-hidden="true" /> 添加小节</Button>
      </fieldset>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="study-actions end course-import-submit">
        <a className="button button-secondary" href="#/courses">取消</a>
        <Button type="submit" disabled={saving || seriesPending || missingCourse || missingChapter}><Upload size={17} aria-hidden="true" /> {saving ? '正在导入…' : '确认导入课程'}</Button>
      </div>
    </form>
  </>;
}

export function DeleteCourseDialog({ course, onDelete, onClose }) {
  const dialog = useRef(null);
  const cancel = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lessons = listLessons(course);
  useEffect(() => {
    dialog.current.showModal();
    cancel.current.focus();
  }, []);

  async function remove(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    if (await onDelete(course.id)) dialog.current?.close();
    else {
      setBusy(false);
      setError('删除失败，请重试。');
    }
  }

  return <dialog ref={dialog} className="edit-dialog" aria-labelledby="delete-course-title" aria-describedby="delete-course-description"
    onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}>
    <div className="dialog-head">
      <h2 id="delete-course-title">删除课程</h2>
      <button type="button" className="icon-button" aria-label="关闭" disabled={busy} onClick={() => dialog.current.close()}><X size={20} /></button>
    </div>
    <p className="delete-course-description" id="delete-course-description">
      删除「<strong>{course.title}</strong>」及其 {course.chapters.length} 个章节、{lessons.length} 个小节、学习资料和进度。此操作无法撤销。
    </p>
    <form onSubmit={remove}>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button ref={cancel} type="button" className="button button-secondary" disabled={busy} onClick={() => dialog.current.close()}>取消</button>
        <Button variant="danger" type="submit" disabled={busy}>{busy ? '正在删除…' : '确认删除课程'}</Button>
      </div>
    </form>
  </dialog>;
}

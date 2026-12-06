import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, FileText, Layers3, ScanText, Upload } from 'lucide-react';
import { Button, PageHeading } from './ui.jsx';
import { SubjectField } from './StudyFields.jsx';
import { csvCards, materialItems } from './transfer.js';
import { lessonHref, resolveLessonRef } from './lessonLinks.js';
import { KNOWLEDGE_FILE_ACCEPT, knowledgeFileNotes } from './knowledgeImport.js';

const MODES = [
  { value: 'text', label: '粘贴文字', icon: FileText },
  { value: 'notes', label: '知识库文件', icon: Upload },
  { value: 'ocr', label: 'PDF / 图片', icon: ScanText },
  { value: 'cards', label: 'CSV / Anki', icon: Layers3 },
];
const LABELS = { cards: '闪卡', notes: '笔记', questions: '题目' };
const FILE_INPUTS = {
  notes: { label: '选择知识库文件', accept: KNOWLEDGE_FILE_ACCEPT },
  ocr: { label: '选择 PDF 或图片', accept: '.pdf,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff' },
  cards: { label: '选择 CSV 或 Anki 卡包', accept: '.csv,.apkg' },
};
const destinationLabel = type => type === 'notes' ? '知识库' : LABELS[type];

async function extract(file, format, language, range, signal) {
  const params = new URLSearchParams({ format, language });
  if (range.first) params.set('first', range.first);
  if (range.last) params.set('last', range.last);
  const response = await fetch(`/api/import?${params}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || '无法读取文件，请重试。');
  return result;
}

export function ImportPage({ workspace, initial, onImport, startInNotes }) {
  const [mode, setMode] = useState(startInNotes ? 'notes' : 'text');
  const [source, setSource] = useState(initial?.source || '');
  const [type, setType] = useState(initial?.type || (startInNotes ? 'notes' : 'cards'));
  const [subject, setSubject] = useState(initial?.subject || '');
  const [language, setLanguage] = useState(workspace.settings.ocrLanguage);
  const [file, setFile] = useState(null);
  const [range, setRange] = useState({ first: '', last: '' });
  const [extracted, setExtracted] = useState(null);
  const [preview, setPreview] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [skippedIds, setSkippedIds] = useState(new Set());
  const activeRead = useRef(null);
  const subjects = [...new Set(
    [...workspace.cards, ...workspace.notes, ...workspace.questions].map(item => item.subject)
  )].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const pdf = /\.pdf$/i.test(file?.name || '');
  const target = mode === 'text' ? type : mode === 'notes' ? 'notes' : 'cards';
  const lesson = mode === 'text' && target !== 'notes' ? resolveLessonRef(workspace.courses, initial?.lesson) : null;

  useEffect(() => () => {
    activeRead.current?.abort();
    activeRead.current = null;
  }, []);

  function resetPreview() {
    setPreview(null);
    setNotice(null);
    setSkippedIds(new Set());
  }

  async function prepare(event, reuseText = false) {
    event.preventDefault();
    if (busy || activeRead.current) return;
    const controller = new AbortController();
    activeRead.current = controller;
    const { signal } = controller;
    resetPreview();
    setBusy(true);
    setReading(mode !== 'text' && !reuseText);
    const fallback = subject.trim() || (mode === 'cards' ? '导入卡片' : '导入资料');
    try {
      let payload;
      let sourceNotice = '';
      if (mode === 'text') {
        payload = { items: materialItems(source, target, fallback) };
      } else if (mode === 'notes') {
        if (!file) throw new Error('请先选择文件。');
        payload = { items: await knowledgeFileNotes(file, fallback, signal) };
      } else {
        if (!file) throw new Error('请先选择文件。');
        if (file.size > 32_000_000) throw new Error('文件超过 32 MB，请分批导入。');
        const format = file.name.split('.').at(-1).toLowerCase();
        if (mode === 'cards' && format === 'csv') payload = csvCards(await file.text(), fallback);
        else if (mode === 'cards' && format === 'apkg') payload = await extract(file, format, language, {}, signal);
        else if (mode === 'ocr') {
          const document = reuseText ? extracted : await extract(file, format, language, range, signal);
          if (signal.aborted) return;
          setExtracted(document);
          payload = { items: materialItems(document.text, 'cards', fallback) };
          sourceNotice = `已读取 ${document.pages} 页，其中 ${document.scannedPages} 页使用 OCR。`;
        } else throw new Error('请选择 CSV 或 APKG 文件。');
      }
      if (signal.aborted) return;
      if (!payload.items.length) throw new Error('没有可导入的记录，请检查材料格式。');
      setPreview(payload.items.map(item => ({ ...item, subject: subject.trim() || item.subject || fallback })));
      const skipped = payload.skipped ? `跳过 ${payload.skipped} 条内容不完整的记录。` : '';
      const media = payload.skippedMedia ? `${payload.skippedMedia} 个附件因格式或大小限制以名称保留。` : '';
      const label = [sourceNotice, skipped, media].filter(Boolean).join(' ');
      if (label) setNotice({ label });
    } catch (error) {
      if (!signal.aborted) setNotice({ error: true, label: error instanceof TypeError ? '未能连接本地导入服务，请重试。' : error.message });
    } finally {
      if (activeRead.current === controller) {
        activeRead.current = null;
        setBusy(false);
        setReading(false);
      }
    }
  }

  function cancelRead() {
    activeRead.current?.abort();
    activeRead.current = null;
    setBusy(false);
    setReading(false);
    setNotice({ label: '已停止读取文件。可更换文件或重试。' });
  }

  async function importRecords() {
    if (busy) return;
    setBusy(true);
    try {
      const selected = preview.filter((_, index) => !skippedIds.has(index));
      const result = await onImport(target, selected, lesson && initial.lesson);
      if (result === null) {
        setNotice({ error: true, label: '写入失败，请检查存储空间后重试。' });
        return;
      }
      const { count, linked, lessonLinked } = result;
      setPreview(null);
      const skipped = selected.length - count - linked;
      const parts = [`已导入 ${count} 条${LABELS[target]}`];
      if (linked) parts.push(`已关联 ${linked} 条已有记录`);
      if (skipped) parts.push(`跳过 ${skipped} 条重复记录`);
      setNotice({ destination: target, lesson: lessonLinked ? lesson : null, label: `${parts.join('，')}。` });
    } finally {
      setBusy(false);
    }
  }

  return <>
    <PageHeading title="导入资料" guide="import">导入前先预览拆出的闪卡、笔记或题目。</PageHeading>
    <section className="panel content-panel">
      {lesson && <p className="section-description">导入后关联到 <a className="text-link" href={lessonHref(lesson)}>{lesson.course.title} · {lesson.lesson.title}</a></p>}
      <div className="segmented" aria-label="导入方式">
        {MODES.map(({ value, label, icon: Icon }) => <Button key={value} variant={mode === value ? 'soft' : 'secondary'} aria-pressed={mode === value} disabled={busy}
          onClick={() => { setMode(value); setFile(null); setExtracted(null); resetPreview(); }}><Icon size={17} />{label}</Button>)}
      </div>
      <form onSubmit={prepare}>
        <fieldset className="study-form import-fields" disabled={busy}>
          <legend className="sr-only">导入材料与选项</legend>
          <div className="fields-pair">
            <SubjectField subjects={subjects} required={false} value={subject} onChange={value => { setSubject(value); resetPreview(); }} />
            {mode === 'text' && <label>导入类型<select value={type} onChange={event => { setType(event.target.value); resetPreview(); }}>
              {Object.entries(LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select></label>}
            {mode === 'ocr' && <label>OCR 语言<select value={language} onChange={event => { setLanguage(event.target.value); setExtracted(null); resetPreview(); }}>
              <option value="chi_sim+eng">简体中文和英语</option><option value="chi_sim">简体中文</option><option value="eng">英语</option>
            </select></label>}
          </div>
          {mode === 'text' ? <label>Markdown 或纯文本<textarea rows={8} maxLength={300000} value={source}
            placeholder={'## 数列极限\n\nQ: 数列 1/n 的极限是什么？\nA: 0。'}
            onChange={event => { setSource(event.target.value); resetPreview(); }} /></label>
            : <label>{FILE_INPUTS[mode].label}
              <input type="file" accept={FILE_INPUTS[mode].accept} key={mode} onChange={event => { setFile(event.target.files[0]); setRange({ first: '', last: '' }); setExtracted(null); resetPreview(); }} required />
            </label>}
          {mode === 'notes' && <p className="section-description">支持 TXT、Markdown、Word（DOCX）、CSV、TSV 和 Excel（XLSX）。Excel 每张非空工作表生成一篇笔记，其他格式每个文件生成一篇。</p>}
          {mode === 'cards' && <p className="section-description">CSV 前两列填正面和背面，可加主题与标签。Anki 卡包保留牌组、标签和可读取的图片、音频。</p>}
          {mode === 'ocr' && <p className="section-description">识别在本机完成。PDF 每批最多 20 页，扫描页和图片使用 OCR。</p>}
          {mode === 'ocr' && pdf && <div className="fields-pair">
            <label>起始页 <span className="optional">选填</span><input type="number" min={1} value={range.first} onChange={event => { setRange({ ...range, first: event.target.value }); setExtracted(null); resetPreview(); }} /></label>
            <label>结束页 <span className="optional">选填</span><input type="number" min={1} value={range.last} onChange={event => { setRange({ ...range, last: event.target.value }); setExtracted(null); resetPreview(); }} /></label>
          </div>}
          <Button type="submit" className="fit-button" disabled={busy}><Upload size={17} /> {busy ? '处理中…' : mode === 'ocr' ? '识别并拆成卡片' : '生成导入预览'}</Button>
        </fieldset>
      </form>
      {reading && <Button variant="secondary" className="button-compact import-cancel" onClick={cancelRead}>停止读取</Button>}
      {extracted && mode === 'ocr' && <details className="extracted-text">
        <summary>检查或修正识别文字 <ChevronDown size={16} /></summary>
        <label className="study-form"><span className="sr-only">识别文字</span><textarea rows={7} value={extracted.text} maxLength={300000} disabled={busy}
          onChange={event => { setExtracted({ ...extracted, text: event.target.value }); resetPreview(); }} /></label>
        <Button variant="secondary" disabled={busy} onClick={event => prepare(event, true)}>重新拆分</Button>
      </details>}
      {notice && <p className={notice.error ? 'inline-error' : 'info-callout'} role={notice.error ? 'alert' : 'status'}>
        {notice.label}{notice.destination && <> <a className="text-link" href={`#/${notice.destination}`}>打开{destinationLabel(notice.destination)}</a></>}
        {notice.lesson && <> <a className="text-link" href={lessonHref(notice.lesson)}>返回小节</a></>}
      </p>}
    </section>
    {preview && <section className="panel content-panel" aria-labelledby="import-preview">
      <div className="section-head"><h2 id="import-preview">待导入 {preview.length - skippedIds.size} 条{LABELS[target]}</h2>
        <Button className="section-action" disabled={busy || preview.length === skippedIds.size} onClick={importRecords}>确认导入</Button></div>
      <div className="import-preview-list">
        {preview.map((item, index) => <label key={index} className="import-preview-item">
          <input type="checkbox" checked={!skippedIds.has(index)} disabled={busy} onChange={() => setSkippedIds(previous => {
            const next = new Set(previous);
            if (next.has(index)) next.delete(index); else next.add(index);
            return next;
          })} />
          <span><strong>{(item.front ?? item.title ?? item.prompt).replace(/\[\[anki-media:\d+\]\]/g, '［媒体］')}</strong>
            <small>{item.subject} · {(item.back ?? item.body ?? item.answer).replace(/\[\[anki-media:\d+\]\]/g, '［媒体］').slice(0, 160)}</small></span>
        </label>)}
      </div>
      <div className="study-actions"><a className="text-link" href={`#/${target}`}>打开{target === 'notes' ? '知识库' : `${LABELS[target]}库`}</a></div>
    </section>}
  </>;
}

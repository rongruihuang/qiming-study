import React, { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, CircleHelp, X } from 'lucide-react';
import { formatDate, safeVideo } from './study.js';
import { COURSE_VIDEO_ACCEPT, courseFileType, readCourseFiles } from './courseMaterials.js';
import { PAGE_GUIDES } from './pageGuides.js';

const RenderMath = lazy(() => import('./math.jsx'));

export function Button({ variant = 'primary', className = '', children, ...props }) {
  return <button type="button" className={`button button-${variant} ${className}`} {...props}>{children}</button>;
}

export function PageHeading(props) {
  return <PageHeadingContent key={JSON.stringify([props.guide, props.title])} {...props} />;
}

function PageHeadingContent({ title, children, actions, guide, className = '' }) {
  const [open, setOpen] = useState(false);
  const guideId = useId();
  const steps = PAGE_GUIDES[guide];
  return (
    <header className={`page-heading ${className}`}>
      <div className="page-heading-copy">
        <div className="page-title-row">
          <h1 tabIndex="-1">{title}</h1>
          {steps && <button type="button" className="page-guide-toggle" aria-expanded={open} aria-controls={guideId}
            onClick={() => setOpen(value => !value)}>
            <CircleHelp size={16} aria-hidden="true" /> 使用指南 <ChevronDown size={14} className="page-guide-chevron" aria-hidden="true" />
          </button>}
        </div>
        {children && <div className="page-subtitle">{children}</div>}
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
      {steps && <section className="page-guide" id={guideId} aria-label={`${title}使用指南`} hidden={!open}>
        <ol>{steps.map(step => <li key={step}>{step}</li>)}</ol>
      </section>}
    </header>
  );
}

export function DateChip({ date }) {
  return <span className="date-chip"><CalendarDays size={17} aria-hidden="true" /> {formatDate(date)}</span>;
}

export function Empty({ icon: Icon, title, children, action }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon size={23} aria-hidden="true" /></span>
      <div><strong>{title}</strong>{children && <p>{children}</p>}</div>
      {action}
    </div>
  );
}

export function Graph() {
  const canvas = useRef(null);

  useEffect(() => {
    const element = canvas.current;
    const render = () => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      const ctx = element.getContext('2d');
      if (!ctx) return;
      ctx.scale(scale, scale);

      const xAxis = height * 0.64;
      const yAxis = width * 0.48;
      const spacing = 25;
      const drawLine = (x1, y1, x2, y2, color, lineWidth = 1) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      };

      const leftFade = ctx.createLinearGradient(0, 0, width, 0);
      leftFade.addColorStop(0, 'rgba(180, 164, 255, 0)');
      leftFade.addColorStop(0.47, 'rgba(180, 164, 255, 0.16)');
      leftFade.addColorStop(1, 'rgba(180, 164, 255, 0.07)');
      for (let y = xAxis % spacing; y < height; y += spacing) {
        drawLine(0, y, width, y, leftFade);
      }
      for (let x = yAxis % spacing; x < width; x += spacing) {
        drawLine(x, 0, x, height, `rgba(180, 164, 255, ${0.15 * Math.min(1, x / (width * 0.5))})`);
      }

      drawLine(width * 0.13, xAxis, width * 0.97, xAxis, 'rgba(216, 206, 255, 0.23)');
      drawLine(yAxis, height * 0.06, yAxis, height * 0.93, 'rgba(216, 206, 255, 0.23)');
      const curve = x => xAxis - height * (
        0.37 * Math.tanh((x / width - 0.53) * 6.5) + 0.09 * Math.sin((x / width - 0.42) * 8.8)
      );

      const asymptote = height * 0.27;
      ctx.setLineDash([4, 6]);
      drawLine(yAxis, asymptote, width * 0.97, asymptote, 'rgba(234, 214, 255, 0.46)');
      ctx.setLineDash([]);

      const stroke = ctx.createLinearGradient(0, 0, width, 0);
      stroke.addColorStop(0, 'rgba(163, 132, 250, 0)');
      stroke.addColorStop(0.32, '#a991fa');
      stroke.addColorStop(0.7, '#d7baff');
      stroke.addColorStop(1, '#ffe0fb');
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.5;
      ctx.shadowColor = '#b197ff';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(0, curve(0));
      for (let x = 2; x <= width; x += 2) ctx.lineTo(x, curve(x));
      ctx.stroke();

      [0.38, 0.58, 0.79].forEach((fraction, index) => {
        const x = width * fraction;
        const y = curve(x);
        ctx.beginPath();
        ctx.fillStyle = index === 2 ? '#f7d9ff' : '#c5adff';
        ctx.arc(x, y, index === 2 ? 4 : 3, 0, 2 * Math.PI);
        ctx.fill();
      });
    };

    const resize = new ResizeObserver(render);
    resize.observe(element);
    return () => resize.disconnect();
  }, []);

  return <canvas className="hero-graph" ref={canvas} aria-hidden="true" />;
}

export function MathText({ value }) {
  const plain = <div className="math-text">{value}</div>;
  if (!value.includes('$')) return plain;
  return <Suspense fallback={plain}><RenderMath value={value} /></Suspense>;
}

export function PracticeCard({ question, number, onRate }) {
  return (
    <article className="practice-card">
      <div className="practice-head">
        <span className="practice-index">第 {number} 题</span>
        {question.source === 'sample' && <span className="pill pill-neutral">示例题</span>}
        {question.result === 'again' && <span className="pill pill-warm">需再练</span>}
        {question.result === 'known' && <span className="pill pill-green">会做</span>}
      </div>
      <MathText value={question.prompt} />
      <details>
        <summary>查看答案与解析 <ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="practice-answer">
          <strong>答案</strong>
          <MathText value={question.answer} />
          <strong>分步解析</strong>
          <MathText value={question.explanation} />
          <div className="practice-actions">
            <Button variant={question.result === 'again' ? 'soft' : 'secondary'} aria-pressed={question.result === 'again'} onClick={() => onRate('again')}>需再练</Button>
            <Button variant={question.result === 'known' ? 'soft' : 'secondary'} aria-pressed={question.result === 'known'} onClick={() => onRate('known')}>
              <Check size={16} aria-hidden="true" /> 会做
            </Button>
          </div>
        </div>
      </details>
    </article>
  );
}

export function EditDialog({ config, onClose }) {
  const dialog = useRef(null);
  const titleInput = useRef(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [sourceKind, setSourceKind] = useState(() => config.item?.playbackSource?.url ? 'url'
    : config.item?.playbackSource?.attachmentId ? 'local' : 'original');
  const isLesson = config.kind === '小节';
  const localVideos = config.item?.attachments?.filter(item => item.kind === 'video') || [];

  useEffect(() => {
    dialog.current.showModal();
    titleInput.current.focus();
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title')).trim();
    const rawVideo = String(form.get('video') || '').trim();
    const video = safeVideo(rawVideo);

    if (!title) return setError(`请输入${config.kind}名称。`);
    if (rawVideo && !video) return setError('请输入以 https:// 或 http:// 开头的视频链接。');
    const minutes = Number(form.get('minutes')) || null;
    const values = isLesson ? { title, video, minutes, playbackSource: null } : { title };
    let attachment;
    setSaving(true);
    setError('');
    try {
      if (isLesson && sourceKind === 'url') {
        const url = safeVideo(String(form.get('playbackUrl') || '').trim());
        if (!url) throw new Error('请输入以 https:// 或 http:// 开头的视频文件直链。');
        values.playbackSource = { url };
      }
      if (isLesson && sourceKind === 'local') {
        const file = form.get('playbackFile');
        const existing = localVideos.find(item => item.id === form.get('playbackAttachment'));
        if (file?.name) {
          if (courseFileType(file.name)?.kind !== 'video') throw new Error('请选择 MP4、WebM 等视频文件。');
          const { attachments } = await readCourseFiles([file]);
          [attachment] = attachments;
        } else if (!existing) {
          throw new Error('请选择要在站内播放的视频文件。');
        }
        values.playbackSource = { attachmentId: (attachment || existing).id };
      }
      if (await config.save(values, attachment)) dialog.current?.close();
      else setError('保存失败，请检查浏览器存储空间后重试。');
    } catch (reason) {
      setError(reason.message || '无法读取视频文件。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} onClose={onClose} className="edit-dialog" aria-labelledby="dialog-title">
      <div className="dialog-head">
        <h2 id="dialog-title">{config.item ? '编辑' : '新建'}{config.kind}</h2>
        <button type="button" className="icon-button" aria-label="关闭" onClick={() => dialog.current.close()}><X size={21} /></button>
      </div>
      <form onSubmit={handleSubmit}>
        <label>{config.kind}名称<input ref={titleInput} name="title" defaultValue={config.item?.title || ''} required maxLength={100} /></label>
        {isLesson && <>
          <label>视频链接 <span>选填</span><input name="video" type="url" placeholder="https://" defaultValue={config.item?.video || ''} maxLength={2048} /></label>
          <label>视频时长（分钟） <span>选填</span><input name="minutes" type="number" min="1" max="10000" defaultValue={config.item?.minutes || ''} /></label>
          <label>站内播放源<select value={sourceKind} onChange={event => setSourceKind(event.target.value)}>
            <option value="original">原视频链接</option>
            <option value="url">视频文件直链</option>
            <option value="local">本地视频文件</option>
          </select></label>
          {sourceKind === 'url' && <label>视频文件直链<input name="playbackUrl" type="url" placeholder="https://…/video.mp4" defaultValue={config.item?.playbackSource?.url || ''} maxLength={2048} required /></label>}
          {sourceKind === 'local' && <>
            {localVideos.length > 0 && <label>已导入的视频<select name="playbackAttachment" defaultValue={config.item?.playbackSource?.attachmentId || ''}>
              <option value="">选择视频</option>
              {localVideos.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>}
            <label>上传视频文件<input name="playbackFile" type="file" accept={COURSE_VIDEO_ACCEPT} /></label>
          </>}
        </>}
        {error && <p className="inline-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button variant="secondary" onClick={() => dialog.current.close()}>取消</Button>
          <Button type="submit" disabled={saving}>保存</Button>
        </div>
      </form>
    </dialog>
  );
}

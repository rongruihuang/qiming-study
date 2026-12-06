import React, { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Download, FileText, Image as ImageIcon, Paperclip, Video, X } from 'lucide-react';
import { Button } from './ui.jsx';
import { bilibiliPlayerUrl, parseBilibiliVideo } from './bilibili.js';
import { attachmentBlob, COURSE_FILES_ACCEPT, courseFileType, validateCourseFile } from './courseMaterials.js';

const ARTIFACTS = { video: Video, image: ImageIcon, document: FileText, note: FileText };
const LABELS = { video: '视频', image: '图片', document: 'PDF', note: '笔记' };

function useObjectUrl(blob) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!blob) return;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  return blob ? url : '';
}

function NativeLessonVideo({ video, attachment, title, onError, resumeAt, onProgress }) {
  // The component is keyed by playback source. IndexedDB returns a new Blob wrapper on each read.
  const [mountedBlob] = useState(() => attachmentBlob(attachment));
  const objectUrl = useObjectUrl(mountedBlob);
  const [resolution, setResolution] = useState('');
  const [resumedAt, setResumedAt] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);
  const checkpoint = useRef({ current: null, saved: resumeAt, nextWrite: 0, restored: false });
  const url = objectUrl || video;

  function readResolution(event) {
    const { videoWidth, videoHeight } = event.currentTarget;
    if (videoWidth && videoHeight) setResolution(`${videoWidth} × ${videoHeight}`);
  }

  function persist(force = false) {
    const state = checkpoint.current;
    const seconds = state.current;
    if (seconds === null || seconds === state.saved || (!force && performance.now() < state.nextWrite)) return;
    state.nextWrite = performance.now() + 15000;
    state.saved = seconds;
    void onProgress(seconds).then(saved => { if (!saved && state.saved === seconds) state.saved = null; });
  }

  function capture(event, force = false) {
    const element = event.currentTarget;
    if (!checkpoint.current.restored || element.seeking || !Number.isFinite(element.duration) || element.duration <= 0) return;
    checkpoint.current.current = element.ended || element.currentTime >= element.duration - 1
      ? 0 : Math.floor(element.currentTime);
    persist(force);
  }

  function restorePosition(event) {
    readResolution(event);
    const state = checkpoint.current;
    if (state.restored) return;
    state.restored = true;
    const player = event.currentTarget;
    if (resumeAt > 0 && Number.isFinite(player.duration) && resumeAt < player.duration - 1) {
      player.currentTime = resumeAt;
      state.saved = resumeAt;
      setResumedAt(resumeAt);
    }
  }

  const flushCheckpoint = useEffectEvent(() => persist(true));
  useEffect(() => {
    const flush = () => flushCheckpoint();
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, []);

  if (!url) return null;
  if (playbackError) return <p className="small-muted lesson-player-status" role="status">视频加载失败，请检查文件格式或在「编辑小节」中更换播放源。</p>;
  return <>
    <video className="lesson-player lesson-player-file" src={url} controls playsInline preload="metadata" aria-label={title}
      onLoadedMetadata={restorePosition} onResize={readResolution} onTimeUpdate={capture}
      onSeeked={event => capture(event, true)} onPause={event => capture(event, true)} onEnded={event => capture(event, true)}
      onError={() => { if (onError) onError(); else setPlaybackError(true); }} />
    {resolution && <p className="small-muted lesson-player-status">当前分辨率 {resolution}</p>}
    {resumedAt > 0 && <p className="small-muted lesson-player-status">
      已定位到 {Math.floor(resumedAt / 60)}:{String(resumedAt % 60).padStart(2, '0')}
    </p>}
  </>;
}

function EmbeddedLessonVideo({ url, platform, title }) {
  return <iframe className="lesson-player" data-platform={platform} src={url} title={`${platform} 播放器 · ${title}`}
    allow="fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />;
}

function BilibiliVideo({ video, title, resumeAt, onProgress }) {
  const reference = parseBilibiliVideo(video);
  const [playback, setPlayback] = useState(null);
  const [useEmbed, setUseEmbed] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    const params = new URLSearchParams({ url: video });
    async function resolveLink() {
      try {
        const response = await fetch(`/api/bilibili-link?${params}`, { signal: request.signal });
        if (!response.ok) throw new Error();
        const playback = await response.json();
        if (!request.signal.aborted) setPlayback(playback);
      } catch {
        if (!request.signal.aborted) setPlayback({});
      }
    }
    resolveLink();
    return () => request.abort();
  }, [video]);

  if (!playback) return <p className="small-muted lesson-player-status" role="status">正在读取 B 站视频画质…</p>;
  if (playback.source && !useEmbed) {
    return <NativeLessonVideo video={playback.source} title={title} resumeAt={resumeAt} onProgress={onProgress}
      onError={() => setUseEmbed(true)} />;
  }
  const player = bilibiliPlayerUrl(reference) || bilibiliPlayerUrl(parseBilibiliVideo(playback.video));
  if (player) return <EmbeddedLessonVideo url={player} platform="B 站" title={title} />;
  return <p className="small-muted lesson-player-status" role="status">B 站播放器加载失败，可点「去 B 站看高清」。</p>;
}

export function LessonVideoPlayer({ player, title, resumeAt, onProgress }) {
  if (player.embedUrl) return <EmbeddedLessonVideo url={player.embedUrl} platform={player.platform} title={title} />;
  return player.bilibili
    ? <BilibiliVideo video={player.url} title={title} resumeAt={resumeAt} onProgress={onProgress} />
    : <NativeLessonVideo video={player.url} attachment={player.attachment} title={title} resumeAt={resumeAt} onProgress={onProgress} />;
}

export function FileSelection({ files, onChange, disabled, label = '添加本地文件' }) {
  const [error, setError] = useState('');

  function select(event) {
    const picked = Array.from(event.target.files);
    event.target.value = '';
    setError('');
    const accepted = files.slice();
    const invalid = [];
    for (const file of picked) {
      try {
        validateCourseFile(file);
        if (!accepted.some(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) {
          accepted.push(file);
        }
      } catch (error) {
        invalid.push(error.message);
      }
    }
    if (accepted.length !== files.length) onChange(accepted);
    if (invalid.length) setError(invalid.join(' '));
  }

  return <div className="course-file-input">
    <label><span><Paperclip size={15} aria-hidden="true" /> {label}</span>
      <input type="file" multiple accept={COURSE_FILES_ACCEPT} disabled={disabled} onChange={select} />
    </label>
    <p className="small-muted">支持视频、图片、PDF、Markdown 和 TXT。</p>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {files.length > 0 && <ul className="selected-course-files">
      {files.map((file, index) => {
        const kind = courseFileType(file.name).kind;
        const Icon = ARTIFACTS[kind];
        return <li key={`${file.name}-${file.lastModified}-${index}`}>
          <Icon size={15} aria-hidden="true" /><span>{file.name}</span>
          <button type="button" className="icon-button" aria-label={`移除待导入的${file.name}`} disabled={disabled}
            onClick={() => onChange(files.filter((_, fileIndex) => fileIndex !== index))}><X size={16} /></button>
        </li>;
      })}
    </ul>}
  </div>;
}

function CourseAttachment({ attachment }) {
  const [blob] = useState(() => attachmentBlob(attachment));
  const url = useObjectUrl(blob);
  const [playbackError, setPlaybackError] = useState(false);

  const Icon = ARTIFACTS[attachment.kind];
  if (!url) return null;
  return <article className="course-attachment">
    <div className="course-attachment-head">
      <Icon size={17} aria-hidden="true" />
      <strong>{attachment.name}</strong>
      {attachment.kind === 'document' && <a className="text-link" href={url} target="_blank" rel="noreferrer">打开 PDF</a>}
      <a className="button button-secondary button-compact" href={url} download={attachment.name} aria-label={`下载${attachment.name}`}><Download size={15} aria-hidden="true" /> 下载</a>
    </div>
    {attachment.kind === 'video' && <video src={url} controls playsInline preload="metadata" aria-label={attachment.name}
      onError={() => setPlaybackError(true)} />}
    {playbackError && <p className="small-muted">当前浏览器无法播放此视频，可以下载后打开。</p>}
    {attachment.kind === 'image' && <img src={url} alt={attachment.name} loading="lazy" />}
  </article>;
}

export function CourseAttachments({ attachments }) {
  if (!attachments?.length) return null;
  return <div className="course-attachment-list">
    {attachments.map(attachment => <CourseAttachment attachment={attachment} key={attachment.id} />)}
  </div>;
}

export function LessonFilesPanel({ attachments, onAdd, notice, disabled }) {
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);

  async function add() {
    if (!files.length || busy || disabled) return;
    setBusy(true);
    try {
      if (await onAdd(files)) setFiles([]);
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel content-panel" aria-labelledby="lesson-files-heading">
    <div className="section-head"><Paperclip size={21} aria-hidden="true" /><h2 id="lesson-files-heading">本地学习资料</h2></div>
    <CourseAttachments attachments={attachments} />
    <FileSelection files={files} onChange={setFiles} disabled={busy || disabled} />
    <Button variant="secondary" className="lesson-attach-button" disabled={!files.length || busy || disabled} onClick={add}>{busy ? '导入中…' : '导入到本节'}</Button>
    {notice && <p className={notice.error ? 'inline-error' : 'inline-success'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}

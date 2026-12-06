import { parseBilibiliVideo } from './bilibili.js';
import { MATERIAL_LIMIT, makeId, newLesson, safeVideo, updateChapter, updateCourse } from './study.js';
import { attachmentData } from './storageDatabase.js';
import { videoEmbed } from './videoEmbeds.js';

const FILE_TYPES = new Map(Object.entries({
  mp4: ['video', 'video/mp4'], m4v: ['video', 'video/mp4'], webm: ['video', 'video/webm'],
  mov: ['video', 'video/quicktime'], ogv: ['video', 'video/ogg'], mkv: ['video', 'video/x-matroska'],
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'],
  gif: ['image', 'image/gif'], webp: ['image', 'image/webp'], avif: ['image', 'image/avif'],
  bmp: ['image', 'image/bmp'], pdf: ['document', 'application/pdf'],
  md: ['note', 'text/markdown'], markdown: ['note', 'text/markdown'], txt: ['note', 'text/plain'],
}));

export const COURSE_FILES_ACCEPT = [...FILE_TYPES.keys()].map(extension => '.' + extension).join(',');
export const COURSE_VIDEO_ACCEPT = [...FILE_TYPES].filter(([, [kind]]) => kind === 'video').map(([extension]) => '.' + extension).join(',');

export function courseFileType(name) {
  if (typeof name !== 'string') return null;
  const format = name.match(/\.([^.]+)$/)?.[1].toLowerCase();
  const type = FILE_TYPES.get(format);
  return type ? { kind: type[0], mime: type[1] } : null;
}

export function attachmentBlob(attachment) {
  if (attachment?.blob instanceof Blob) return attachment.blob;
  if (attachment?.bytes instanceof ArrayBuffer) return new Blob([attachment.bytes], { type: attachment.mime });
  return null;
}

export async function readAttachmentBlob(attachment, signal) {
  signal?.throwIfAborted();
  return attachmentBlob(attachment);
}

export function lessonPlayback(lesson) {
  const source = lesson.playbackSource;
  const attachment = lesson.attachments?.find(item => item.kind === 'video' && item.id === source?.attachmentId);
  if (attachment) return { key: `attachment:${attachment.id}`, attachment };
  const selectedUrl = safeVideo(source?.url);
  if (selectedUrl) return { key: `url:${selectedUrl}`, url: selectedUrl };
  const originalUrl = safeVideo(lesson.video);
  if (!originalUrl) return null;
  if (parseBilibiliVideo(originalUrl)) return { key: `bilibili:${originalUrl}`, url: originalUrl, bilibili: true };
  const url = new URL(originalUrl);
  const embed = videoEmbed(url);
  if (embed) return { key: `embed:${embed.embedUrl}`, ...embed };
  if (courseFileType(url.pathname)?.kind === 'video') return { key: `url:${originalUrl}`, url: originalUrl };
  return null;
}

export function validateCourseFile(file) {
  if (!courseFileType(file.name)) throw new Error(`「${file.name}」的格式暂不支持。`);
  if (!file.size) throw new Error(`「${file.name}」是空文件。`);
}

export async function readCourseFiles(files) {
  const noteParts = [];
  const attachments = [];
  let noteLength = 0;
  for (const file of files) {
    validateCourseFile(file);
    const { kind, mime } = courseFileType(file.name);
    if (kind === 'note') {
      if (file.size > MATERIAL_LIMIT * 4) throw new Error(`「${file.name}」太长，请拆分成多个小节。`);
      const body = (await file.text()).trim();
      noteLength += body.length;
      if (noteLength > MATERIAL_LIMIT) throw new Error('这一小节的笔记太长，请拆分成多个小节。');
      if (body) noteParts.push(`## ${file.name}\n\n${body}`);
    } else {
      const data = await attachmentData(file.slice(0, file.size, mime));
      attachments.push({ id: makeId(), name: file.name, kind, mime, ...data });
    }
  }
  return { noteParts, attachments };
}

export function appendLessonNotes(notes, parts) {
  const completed = [notes, ...parts].filter(part => part.trim()).join('\n\n');
  if (completed.length > MATERIAL_LIMIT) {
    throw new Error(`每个小节可保存 ${MATERIAL_LIMIT.toLocaleString('zh-CN')} 字笔记，请拆分成多个小节。`);
  }
  return completed;
}

export async function prepareImportedLesson(draft) {
  const title = draft.title.trim();
  if (!title) throw new Error('请输入小节名称。');
  const video = safeVideo(draft.video.trim());
  if (draft.video.trim() && !video) throw new Error(`「${title}」的视频链接需要以 http:// 或 https:// 开头。`);
  const { noteParts, attachments } = await readCourseFiles(draft.files);
  const notes = appendLessonNotes(draft.notes.trim(), noteParts);
  if (!video && !notes && !attachments.length) throw new Error(`请为「${title}」添加学习资料。`);
  return newLesson({ title, video, notes, attachments, minutes: Number(draft.minutes) || null });
}

export async function prepareCourseImportEntry(draft) {
  const series = draft.series?.data;
  if (!series) return prepareImportedLesson(draft);

  const selected = series.episodes[series.selectedPage - 1];
  const titleOverride = draft.title.trim();
  const minutesOverride = Number(draft.minutes) || null;
  const original = await prepareImportedLesson({
    ...draft, title: titleOverride || selected.title, video: selected.video, minutes: minutesOverride ?? selected.minutes,
  });
  return {
    series, original, sourceVideo: safeVideo(draft.video.trim()), titleOverride, minutesOverride,
  };
}

function mergeVideoSeries(lessons, { series, original, sourceVideo, titleOverride, minutesOverride }) {
  const existing = new Map();
  const reusedIds = new Set();
  let insertAt = lessons.length;
  for (const [index, lesson] of lessons.entries()) {
    const reference = parseBilibiliVideo(lesson.video);
    const sameVideo = reference?.id === series.bvid || reference?.id === `av${series.aid}`;
    const page = lesson.video === sourceVideo ? series.selectedPage : sameVideo && reference.page;
    if (!page || page > series.episodes.length || existing.has(page)) continue;
    insertAt = Math.min(insertAt, index);
    existing.set(page, lesson);
    reusedIds.add(lesson.id);
  }

  const ordered = series.episodes.map(({ page, ...episode }) => {
    const previous = existing.get(page);
    if (page !== series.selectedPage) return previous ?? newLesson(episode);
    if (!previous) return original;
    return {
      ...previous,
      title: titleOverride || previous.title,
      minutes: minutesOverride ?? previous.minutes ?? original.minutes,
      notes: original.notes && original.notes !== previous.notes
        ? appendLessonNotes(previous.notes, [original.notes]) : previous.notes,
      attachments: [...(previous.attachments || []), ...original.attachments],
    };
  });
  return [...lessons.slice(0, insertAt), ...ordered, ...lessons.slice(insertAt).filter(lesson => !reusedIds.has(lesson.id))];
}

function addImportedLessons(lessons, entries) {
  return entries.reduce((updated, entry) => {
    if (entry.series) return mergeVideoSeries(updated, entry);
    updated.push(entry);
    return updated;
  }, [...lessons]);
}

export function importCourseLessons(workspace, destination, entries) {
  const { courseId, courseTitle, chapterId, chapterTitle } = destination;
  if (!entries.length) throw new Error('请至少添加一个小节。');
  const newChapter = () => ({ id: makeId(), title: chapterTitle, lessons: addImportedLessons([], entries) });
  if (!courseId) {
    const created = { id: makeId(), title: courseTitle, chapters: [newChapter()] };
    return { ...workspace, activeCourseId: created.id, courses: [...workspace.courses, created] };
  }
  const course = workspace.courses.find(item => item.id === courseId);
  if (!course || (chapterId && !course.chapters.some(chapter => chapter.id === chapterId))) {
    throw new Error('导入目标已变更，请重新选择课程和章节。');
  }
  const updated = chapterId
    ? updateChapter(workspace, courseId, chapterId, chapter => ({ ...chapter, lessons: addImportedLessons(chapter.lessons, entries) }))
    : updateCourse(workspace, courseId, current => ({ ...current, chapters: [...current.chapters, newChapter()] }));
  return { ...updated, activeCourseId: courseId };
}

export function deleteCourse(workspace, courseId) {
  if (!workspace.courses.some(course => course.id === courseId)) return workspace;
  const courses = workspace.courses.filter(course => course.id !== courseId);
  const activeCourseId = courses.some(course => course.id === workspace.activeCourseId)
    ? workspace.activeCourseId : courses[0]?.id ?? null;
  const lastLesson = workspace.lastLesson?.courseId === courseId ? { lastLesson: null } : {};
  return { ...workspace, courses, activeCourseId, ...lastLesson };
}

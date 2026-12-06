const subject = ['主题与标签', ['subject', 'tags']];
const provenance = ['来源', ['provenance', 'lessonSources']];
const collectionFields = {
  cards: [
    ['正面', ['front']], ['背面', ['back']], subject,
    ['复习安排', ['dueOn', 'interval', 'repetitions', 'ease', 'lastRating']], ['媒体', ['media']], provenance,
  ],
  notes: [['标题', ['title']], ['正文', ['body']], subject, provenance],
  questions: [
    ['题干', ['prompt']], ['题型与选项', ['kind', 'options', 'correctIndex']], ['答案与解析', ['answer', 'hint', 'explanation']],
    ['作答草稿', ['draft']], ['练习记录', ['attempts']], subject, provenance,
  ],
  tasks: [['标题', ['title']], ['主题', ['subject']], ['日期与完成状态', ['dueOn', 'completedOn']]],
};
const lessonFields = [
  ['小节名称与资料', ['title', 'video', 'minutes']], ['学习笔记', ['notes']],
  ['完成与复习安排', ['completedOn', 'review']], ['小节练习', ['questions']], ['播放来源', ['playbackSource']],
];

function sameValue(first, second) {
  const pairs = [[first, second]];
  while (pairs.length) {
    const [left, right] = pairs.pop();
    if (left === right) continue;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(right, key)) return false;
      pairs.push([left[key], right[key]]);
    }
  }
  return true;
}

function fieldValue(record, key) {
  if (key === 'media') return record.media ?? [];
  return record[key] ?? null;
}

function changedFields(first, second, groups) {
  return groups.filter(([, keys]) => keys.some(key => !sameValue(fieldValue(first, key), fieldValue(second, key))))
    .map(([label]) => label);
}

const chunkSize = 256 * 1024;
const yieldToPage = () => new Promise(resolve => setTimeout(resolve, 0));

function attachmentSize(attachment) {
  return attachment.blob?.size ?? attachment.bytes?.byteLength ?? attachment.size ?? null;
}

async function readChunk(blob, offset, length) {
  return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
}

async function sameAttachments(first = [], second = [], signal) {
  if (first.length !== second.length) return false;
  for (const [index, left] of first.entries()) {
    signal?.throwIfAborted();
    const right = second[index];
    const size = attachmentSize(left);
    if (size === null || attachmentSize(right) !== size
      || ['id', 'name', 'kind', 'mime'].some(key => left[key] !== right[key])) return false;
    if ((left.blob && left.blob === right.blob) || (left.bytes && left.bytes === right.bytes)
      || (left.remoteId && left.remoteId === right.remoteId)) continue;
    const [leftBlob, rightBlob] = await Promise.all([readAttachmentBlob(left, signal), readAttachmentBlob(right, signal)]);
    if (!leftBlob || !rightBlob) return false;
    for (let offset = 0; offset < size; offset += chunkSize) {
      signal?.throwIfAborted();
      const length = Math.min(chunkSize, size - offset);
      const [leftBytes, rightBytes] = await Promise.all([readChunk(leftBlob, offset, length), readChunk(rightBlob, offset, length)]);
      if (leftBytes.length !== rightBytes.length || !leftBytes.every((value, at) => value === rightBytes[at])) return false;
      if (offset && offset % (16 * chunkSize) === 0) await yieldToPage();
    }
  }
  return true;
}

const courseLayout = course => course.chapters.map(chapter => [chapter.id, chapter.title, chapter.lessons.map(lesson => lesson.id)]);
const playback = lesson => lesson.playbackPosition
  ? [lesson.playbackPosition.sourceKey, lesson.playbackPosition.seconds] : null;

async function compareCourse(current, incoming, signal) {
  const fields = new Set();
  if (current.title !== incoming.title || Boolean(current.sample) !== Boolean(incoming.sample)) fields.add('课程名称或标记');
  if (!sameValue(courseLayout(current), courseLayout(incoming))) fields.add('章节与小节结构');
  const localChapters = new Map(current.chapters.map(chapter => [chapter.id, chapter]));
  const lessons = [];
  for (const chapter of incoming.chapters) {
    const local = localChapters.get(chapter.id);
    if (!local) continue;
    const localLessons = new Map(local.lessons.map(lesson => [lesson.id, lesson]));
    for (const entry of chapter.lessons) {
      signal?.throwIfAborted();
      const lesson = localLessons.get(entry.id);
      if (!lesson) continue;
      const difference = changedFields(lesson, entry, lessonFields);
      if (!sameValue(playback(lesson), playback(entry))) difference.push('播放位置');
      if (!(await sameAttachments(lesson.attachments, entry.attachments, signal))) difference.push('课程附件');
      if (difference.length) {
        difference.forEach(field => fields.add(field));
        lessons.push({ id: `${chapter.id}:${entry.id}`, chapter: chapter.title, title: entry.title, fields: difference });
      }
    }
  }
  return { fields: [...fields], lessons };
}

export async function findWorkspaceMergeConflicts(current, incoming, { signal } = {}) {
  const conflicts = [];
  let compared = 0;
  for (const type of ['courses', ...Object.keys(collectionFields)]) {
    const known = new Map(current[type].map(item => [item.id, item]));
    for (const backup of incoming[type]) {
      signal?.throwIfAborted();
      const local = known.get(backup.id);
      if (!local) continue;
      const difference = type === 'courses'
        ? await compareCourse(local, backup, signal)
        : { fields: changedFields(local, backup, collectionFields[type]) };
      if (difference.fields.length) conflicts.push({ type, local, backup, ...difference });
      if (++compared % 128 === 0) await yieldToPage();
    }
  }
  return conflicts;
}
import { readAttachmentBlob } from './courseMaterials.js';

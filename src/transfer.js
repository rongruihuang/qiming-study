import Papa from 'papaparse';
import { ENTITY_TYPES, LOCAL_PROFILE, WORKSPACE_VERSION, newEntity, tagsFrom } from './library.js';
import { courseFileType } from './courseMaterials.js';
import { lessonRefKey } from './lessonLinks.js';
import { lastOpenedLesson, safeVideo } from './study.js';

const FORMAT = 'qiming-workspace';
const MAX_BATCH = 5000;
const CSV_CARD_FIELDS = ['front', 'back', 'subject', 'tags'];
const CSV_ESCAPED_FIELDS = 'qiming_escaped_v1';
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const text = value => typeof value === 'string';
const nonempty = value => text(value) && Boolean(value.trim());
const integer = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const list = (values, check) => Array.isArray(values) && values.every(check);
const named = item => item && nonempty(item.id) && nonempty(item.title);
const owned = item => item && nonempty(item.id) && date(item.createdOn) && date(item.updatedOn);
const classified = item => owned(item) && nonempty(item.subject) && list(item.tags, nonempty);
const distinct = items => new Set(items.map(item => item.id)).size === items.length;
const lessonSources = refs => refs === undefined || (list(refs, ref =>
  ref && nonempty(ref.courseId) && nonempty(ref.chapterId) && nonempty(ref.lessonId))
  && new Set(refs.map(lessonRefKey)).size === refs.length);

function validCourseAttachments(attachments, archive) {
  if (attachments === undefined) return true;
  return list(attachments, attachment => {
    const format = courseFileType(attachment?.name);
    return archive && format && format.kind !== 'note' && format.kind === attachment.kind && format.mime === attachment.mime
      && nonempty(attachment.id) && integer(attachment.size, 1) && /^attachments\/\d+$/.test(attachment.path);
  }) && distinct(attachments);
}

function validCourse(course, archive) {
  return named(course) && list(course.chapters, chapter => named(chapter) && list(chapter.lessons, lesson =>
    named(lesson) && text(lesson.notes) && text(lesson.video) && (lesson.minutes === null || integer(lesson.minutes, 1))
      && validCourseAttachments(lesson.attachments, archive)
      && validPlaybackSource(lesson.playbackSource, lesson.attachments)
      && (lesson.playbackPosition == null || (nonempty(lesson.playbackPosition.sourceKey)
        && integer(lesson.playbackPosition.seconds) && integer(lesson.playbackPosition.updatedAt)))
      && (lesson.completedOn === null || date(lesson.completedOn))
      && (lesson.review === null || (integer(lesson.review?.stage) && (lesson.review.dueOn === null || date(lesson.review.dueOn))))
      && list(lesson.questions, question => question && nonempty(question.id) && nonempty(question.prompt)
        && text(question.answer) && text(question.explanation) && [null, 'again', 'known'].includes(question.result))
  ));
}

function validPlaybackSource(source, attachments) {
  if (source == null) return true;
  if (source.url) return text(source.url) && Boolean(safeVideo(source.url)) && source.attachmentId === undefined;
  return nonempty(source.attachmentId) && (attachments || []).some(item => item.id === source.attachmentId && item.kind === 'video');
}

function validMedia(media) {
  return media === undefined || (list(media, item => item && ['image', 'audio'].includes(item.kind)
    && nonempty(item.name) && text(item.src)
    && (item.kind === 'image' ? /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/=]+$/i : /^data:audio\/(?:mpeg|ogg|wav|mp4);base64,[a-z\d+/=]+$/i).test(item.src)));
}

const validators = {
  cards: item => classified(item) && nonempty(item.front) && nonempty(item.back) && date(item.dueOn)
    && integer(item.interval) && integer(item.repetitions) && Number.isFinite(item.ease)
    && item.ease >= 1.3 && item.ease <= 3.2 && validMedia(item.media) && lessonSources(item.lessonSources),
  notes: item => classified(item) && nonempty(item.title) && text(item.body),
  questions: item => classified(item) && nonempty(item.prompt) && nonempty(item.answer) && text(item.hint)
    && text(item.explanation) && text(item.draft) && list(item.options, nonempty) && lessonSources(item.lessonSources)
    && ((item.kind === 'open' && item.correctIndex === null)
      || (item.kind === 'choice' && item.options.length >= 2 && integer(item.correctIndex, 0, item.options.length - 1)))
    && list(item.attempts, attempt => attempt && date(attempt.on) && ['correct', 'wrong'].includes(attempt.result)
      && text(attempt.response) && text(attempt.reason)),
  tasks: item => owned(item) && named(item) && nonempty(item.subject) && date(item.dueOn)
    && (item.completedOn === null || date(item.completedOn)),
};

export function encodeBackup(workspace, now = new Date()) {
  const { reviewRounds: _localRounds, ...saved } = workspace;
  return JSON.stringify({ format: FORMAT, version: WORKSPACE_VERSION, exportedAt: now.toISOString(), workspace: saved }, null, 2);
}

export function decodeBackup(raw, { archive = false } = {}) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('无法读取 JSON 备份。');
  }
  if (data?.format !== FORMAT || data.version !== WORKSPACE_VERSION) throw new Error('请选择启明导出的同版本备份。');
  if (!isBackupWorkspace(data.workspace, archive)) throw new Error('备份内有无效记录，未写入任何数据。');
  const { reviewRounds: _localRounds, ...workspace } = data.workspace;
  return workspace;
}

export function isBackupWorkspace(workspace, archive) {
  const settings = workspace?.settings;
  const activity = workspace?.activity;
  return workspace?.version === WORKSPACE_VERSION
    && list(workspace.courses, course => validCourse(course, archive)) && distinct(workspace.courses)
    && (workspace.activeCourseId === null || workspace.courses.some(course => course.id === workspace.activeCourseId))
    && (workspace.lastLesson == null || Boolean(lastOpenedLesson(workspace.courses, workspace.lastLesson)))
    && ENTITY_TYPES.every(type => list(workspace[type], validators[type]) && distinct(workspace[type]))
    && nonempty(settings?.name) && integer(settings.cardGoal, 1, 999) && integer(settings.questionGoal, 1, 999)
    && ['chi_sim+eng', 'chi_sim', 'eng'].includes(settings.ocrLanguage)
    && list(workspace.checkIns, date) && activity != null && typeof activity === 'object' && !Array.isArray(activity)
    && Object.entries(activity).every(([key, value]) => date(key) && value && integer(value.cards) && integer(value.questions));
}

const MERGE_COLLECTIONS = ['courses', ...ENTITY_TYPES];

function missingById(existing, incoming) {
  const known = new Set(existing.map(item => item.id));
  return incoming.filter(item => !known.has(item.id));
}

export function summarizeWorkspaceMerge(current, incoming, merged) {
  return Object.fromEntries(MERGE_COLLECTIONS.map(type => {
    const added = merged ? merged[type].length - current[type].length : missingById(current[type], incoming[type]).length;
    return [type, { added, kept: incoming[type].length - added }];
  }));
}

export function restoreWorkspace(current, incoming, mode) {
  if (mode === 'replace') return { ...incoming, profileId: current.profileId || LOCAL_PROFILE };
  const combined = { ...current, activeCourseId: current.activeCourseId || incoming.activeCourseId };
  for (const [day, value] of Object.entries(incoming.activity)) {
    const saved = current.activity[day];
    if (saved && saved.cards >= value.cards && saved.questions >= value.questions) continue;
    if (combined.activity === current.activity) combined.activity = { ...current.activity };
    combined.activity[day] = {
      cards: Math.max(saved?.cards ?? 0, value.cards),
      questions: Math.max(saved?.questions ?? 0, value.questions),
    };
  }
  const checkIns = [...new Set([...current.checkIns, ...incoming.checkIns])].sort();
  if (checkIns.length !== current.checkIns.length || checkIns.some((day, index) => day !== current.checkIns[index])) {
    combined.checkIns = checkIns;
  }
  for (const type of MERGE_COLLECTIONS) {
    const added = missingById(current[type], incoming[type]);
    if (added.length) combined[type] = [...current[type], ...added];
  }
  if (!lastOpenedLesson(current.courses, current.lastLesson) && lastOpenedLesson(combined.courses, incoming.lastLesson)) {
    combined.lastLesson = incoming.lastLesson;
  }
  return Object.keys(combined).some(key => combined[key] !== current[key]) ? combined : current;
}

export function csvCards(raw, subject) {
  const parsed = Papa.parse(raw.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' });
  if (parsed.errors.some(error => error.type === 'Quotes')) throw new Error('CSV 的引号不匹配。');
  const rows = parsed.data;
  if (!rows.length) throw new Error('CSV 中没有卡片。');
  const header = rows[0].map(cell => cell.trim().toLowerCase());
  const columns = {
    front: header.findIndex(cell => ['front', '正面', 'question', '问题'].includes(cell)),
    back: header.findIndex(cell => ['back', '背面', 'answer', '答案'].includes(cell)),
    subject: header.findIndex(cell => ['subject', '主题', 'deck', '牌组'].includes(cell)),
    tags: header.findIndex(cell => ['tags', '标签'].includes(cell)),
  };
  const headerUsed = columns.front >= 0 && columns.back >= 0;
  const cards = headerUsed ? rows.slice(1) : rows;
  const escapedColumn = headerUsed ? header.indexOf(CSV_ESCAPED_FIELDS) : -1;
  if (cards.length > MAX_BATCH) throw new Error(`每批最多导入 ${MAX_BATCH} 条记录。`);
  const items = cards.map(row => {
    const escapedFields = (row[escapedColumn] ?? '').split(' ');
    const value = (key, fallback) => {
      const cell = row[headerUsed ? columns[key] : fallback] ?? '';
      if (escapedFields.includes(key) && cell.startsWith("'") && CSV_FORMULA_PREFIX.test(cell.slice(1))) {
        return cell.slice(1).trim();
      }
      return cell.trim();
    };
    return {
      front: value('front', 0),
      back: value('back', 1),
      subject: value('subject', 2) || subject,
      tags: tagsFrom(value('tags', 3)),
    };
  }).filter(item => item.front && item.back);
  if (!items.length) throw new Error('每行需要正面和背面两列。');
  return { items, skipped: cards.length - items.length };
}

export function exportCards(cards) {
  return '\uFEFF' + Papa.unparse({
    fields: [...CSV_CARD_FIELDS, CSV_ESCAPED_FIELDS],
    data: cards.map(card => {
      const row = [card.front, card.back, card.subject, card.tags.join(',')];
      // Record which apostrophes Papa adds so reimport also preserves literal ones.
      const escapedFields = CSV_CARD_FIELDS.filter((_, index) => CSV_FORMULA_PREFIX.test(row[index]));
      return [...row, escapedFields.join(' ')];
    }),
  }, { escapeFormulae: CSV_FORMULA_PREFIX });
}

function sections(source, headingPattern = /^#{1,3}\s+(.+?)\s*#*\s*$/) {
  const blocks = [];
  let current = { title: '', lines: [] };
  let fence = null;
  function end() {
    const body = current.lines.join('\n').trim();
    if (body) blocks.push({ title: current.title, body });
  }
  for (const line of source.trim().split(/\r?\n/)) {
    const marker = line.match(/^\s*(```|~~~)/)?.[1];
    if (marker && (!fence || fence === marker)) fence = fence ? null : marker;
    const heading = !fence && line.match(headingPattern);
    if (heading) {
      end();
      current = { title: heading[1], lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  end();
  return blocks;
}

function qAndA(value) {
  const explicit = value.match(/^(?:Q|问|问题)[：:]\s*([\s\S]+?)\n\s*(?:A|答|答案)[：:]\s*([\s\S]+)$/i);
  const pair = explicit || value.match(/^([^:\n]+?)\s*::\s*([\s\S]+)$/);
  if (!pair) return null;
  const front = pair[1].trim();
  const back = pair[2].trim();
  return front && back ? { front, back } : null;
}

function recallPair(block) {
  const pair = qAndA(block.body);
  if (pair) return pair;
  const definition = block.body.match(/^\s*[-*]?\s*([^：:\n]{1,50})[：:]\s*(.+)$/s);
  if (definition && definition[2].trim()) return { front: `${definition[1].trim()}指什么？`, back: definition[2].trim() };
  if (block.title) return { front: `回忆「${block.title}」的要点。`, back: block.body };
  const line = block.body.split('\n')[0].replace(/^\s*[-*]\s*/, '').trim();
  const cue = line.length > 28 ? line.slice(0, 28) + '…' : line;
  return { front: `补充「${cue}」相关的要点。`, back: block.body };
}

export function materialItems(source, type, subject) {
  if (!['cards', 'notes', 'questions'].includes(type)) throw new Error('无效的导入目标。');
  if (!source.trim()) throw new Error('请提供有内容的学习材料。');
  if (type === 'notes') return sections(source, /^#\s+(.+?)\s*#*\s*$/).map((block, index) => ({
    subject, tags: [], title: block.title || `${subject} · 导入笔记 ${index + 1}`, body: block.body,
  }));
  const parts = sections(source).flatMap(block => {
    const paragraphs = block.body.trim().split(/\n\s*\n|\n(?=\s*(?:Q|问|问题)[：:]|[ \t]*(?!(?:A|答|答案)[：:])[^：:\n]{1,45}[：:]\s*\S)/i).filter(entry => entry.trim());
    return paragraphs.map(body => ({ title: block.title, body: body.trim() }));
  });
  if (parts.length > MAX_BATCH) throw new Error(`每批最多导入 ${MAX_BATCH} 条记录。`);
  return parts.map(block => {
    const pair = recallPair(block);
    if (type === 'cards') return { ...pair, subject, tags: [] };
    return { prompt: pair.front, answer: pair.back, subject, tags: [] };
  });
}

export function addImported(workspace, type, candidates) {
  const key = item => JSON.stringify([item.subject, item.front ?? item.title ?? item.prompt, item.back ?? item.body ?? item.answer, item.media?.length ? item.media : null]);
  const saved = workspace[type];
  const records = [...saved];
  const seen = new Map();
  const linked = new Set();
  for (const [index, item] of saved.entries()) {
    const signature = key(item);
    if (!seen.has(signature)) seen.set(signature, index);
  }
  for (const values of candidates) {
    const signature = key(values);
    const index = seen.get(signature);
    if (index === undefined) {
      seen.set(signature, records.length);
      records.push(newEntity(type, values));
    } else if (values.lessonSources?.length) {
      const original = records[index];
      const refs = original.lessonSources ?? [];
      const known = new Set(refs.map(lessonRefKey));
      const added = values.lessonSources.filter(ref => !known.has(lessonRefKey(ref)));
      if (added.length) {
        records[index] = { ...original, lessonSources: [...refs, ...added] };
        if (index < saved.length) linked.add(index);
      }
    }
  }
  const count = records.length - saved.length;
  return { workspace: count || linked.size ? { ...workspace, [type]: records } : workspace, count, linked: linked.size };
}

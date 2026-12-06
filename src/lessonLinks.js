import { findLesson, listLessons } from './study.js';

export function lessonRef({ course, chapter, lesson }) {
  return { courseId: course.id, chapterId: chapter.id, lessonId: lesson.id };
}

export function lessonRefKey({ courseId, chapterId, lessonId }) {
  return JSON.stringify([courseId, chapterId, lessonId]);
}

export function resolveLessonRef(courses, ref) {
  return ref ? findLesson(courses, ref.lessonId, ref.courseId, ref.chapterId) : null;
}

export function lessonHref(entry) {
  return `#/lesson?${new URLSearchParams(lessonRef(entry))}`;
}

function legacyLessonId(item) {
  const id = item.provenance?.kind === 'assistant' ? item.provenance.lessonId : null;
  return id && !item.lessonSources?.some(ref => ref.lessonId === id) ? id : null;
}

// Older backups identify the lesson by ID alone.
function uniqueLesson(courses, id) {
  const matches = courses.flatMap(course => listLessons(course)
    .filter(({ lesson }) => lesson.id === id)
    .map(entry => ({ ...entry, course })));
  return matches.length === 1 ? matches[0] : null;
}

export function recordLessons(item, courses) {
  const linked = (item.lessonSources ?? []).map(ref => resolveLessonRef(courses, ref)).filter(Boolean);
  const legacyId = legacyLessonId(item);
  const legacy = legacyId && uniqueLesson(courses, legacyId);
  if (legacy) linked.push(legacy);
  return linked;
}

export function linkedLessonItems(items, entry, courses) {
  const key = lessonRefKey(lessonRef(entry));
  const id = entry.lesson.id;
  const legacy = items.some(item => legacyLessonId(item) === id) && uniqueLesson(courses, id);
  return items.filter(item => item.lessonSources?.some(ref => lessonRefKey(ref) === key)
    || (legacy && legacyLessonId(item) === id));
}

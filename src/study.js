export const STORAGE_KEY = 'qiming.study.v1';
export const MATERIAL_LIMIT = 100000;
const REVIEW_INTERVALS = [1, 3, 7, 14];

export function localDate(date = new Date(), offset = 0) {
  const local = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  const year = local.getFullYear();
  const month = String(local.getMonth() + 1).padStart(2, '0');
  const day = String(local.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(new Date(year, month - 1, day));
}

export function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function newLesson({ id = makeId(), ...values }) {
  return { id, notes: '', questions: [], completedOn: null, review: null, ...values };
}

export function listLessons(course) {
  return course?.chapters.flatMap((chapter, chapterIndex) =>
    chapter.lessons.map((lesson, lessonIndex) => ({ lesson, lessonIndex, chapter, chapterIndex }))
  ) ?? [];
}

export function findLesson(courses, lessonId, courseId, chapterId) {
  for (const course of courses) {
    if (courseId !== undefined && course.id !== courseId) continue;
    for (const [chapterIndex, chapter] of course.chapters.entries()) {
      if (chapterId !== undefined && chapter.id !== chapterId) continue;
      const lessonIndex = chapter.lessons.findIndex(lesson => lesson.id === lessonId);
      if (lessonIndex >= 0) return { course, chapter, chapterIndex, lesson: chapter.lessons[lessonIndex], lessonIndex };
    }
  }
  return null;
}

export function lastOpenedLesson(courses, saved) {
  if (!saved?.courseId || !saved.lessonId) return null;
  return findLesson(courses, saved.lessonId, saved.courseId);
}

export function rememberLesson(workspace, courseId, lessonId) {
  const previous = workspace.lastLesson;
  if (previous && previous.courseId === courseId && previous.lessonId === lessonId) return workspace;
  const lastLesson = { courseId, lessonId };
  return lastOpenedLesson(workspace.courses, lastLesson) ? { ...workspace, lastLesson } : workspace;
}

export function listReviews(workspace) {
  return workspace.courses.flatMap(course =>
    listLessons(course).filter(({ lesson }) => lesson.review?.dueOn).map(entry => ({
      ...entry, course,
    }))
  ).sort((a, b) => a.lesson.review.dueOn.localeCompare(b.lesson.review.dueOn));
}

export function updateCourse(workspace, courseId, update) {
  return {
    ...workspace,
    courses: workspace.courses.map(course => course.id === courseId ? update(course) : course),
  };
}

export function updateChapter(workspace, courseId, chapterId, update) {
  return updateCourse(workspace, courseId, course => ({
    ...course,
    chapters: course.chapters.map(chapter => chapter.id === chapterId ? update(chapter) : chapter),
  }));
}

export function updateLesson(workspace, courseId, chapterId, lessonId, update) {
  return updateChapter(workspace, courseId, chapterId, chapter => ({
    ...chapter,
    lessons: chapter.lessons.map(lesson => lesson.id === lessonId ? update(lesson) : lesson),
  }));
}

export function completeLesson(lesson, now = new Date()) {
  if (lesson.completedOn) return lesson;
  return { ...lesson, completedOn: localDate(now), review: { stage: 0, dueOn: localDate(now, 1) } };
}

export function submitReview(lesson, result, now = new Date()) {
  if (!lesson.review?.dueOn || lesson.review.dueOn > localDate(now)) return lesson;
  const stage = result === 'again' ? 0 : lesson.review.stage + 1;
  const interval = REVIEW_INTERVALS[stage];
  return {
    ...lesson,
    review: { stage, dueOn: interval ? localDate(now, interval) : null },
  };
}

export function moveItem(items, index, step) {
  const target = index + step;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return items;
  const reordered = items.slice();
  [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
  return reordered;
}

export function safeVideo(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

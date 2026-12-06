import { localDate, makeId } from './study.js';

export const LOCAL_PROFILE = 'local';
export const WORKSPACE_VERSION = 2;
export const DEFAULT_SETTINGS = { name: '我的学习空间', cardGoal: 10, questionGoal: 5, ocrLanguage: 'chi_sim+eng' };
export const RATINGS = [
  { id: 'again', label: '重来' },
  { id: 'hard', label: '困难' },
  { id: 'good', label: '记得' },
  { id: 'easy', label: '轻松' },
];
export const ENTITY_TYPES = ['cards', 'notes', 'questions', 'tasks'];

export function newEntity(type, values, today = localDate()) {
  const timestamps = { id: makeId(), createdOn: today, updatedOn: today };
  if (type === 'cards') return { ...timestamps, dueOn: today, interval: 0, repetitions: 0, ease: 2.5, ...values };
  if (type === 'questions') return { ...timestamps, kind: 'open', options: [], correctIndex: null, hint: '', explanation: '', attempts: [], draft: '', ...values };
  if (type === 'tasks') return { ...timestamps, completedOn: null, ...values };
  return { ...timestamps, ...values };
}

export function upgradeWorkspace(legacy, profileId = LOCAL_PROFILE) {
  if (legacy?.version === WORKSPACE_VERSION) return { ...legacy, profileId };
  if (legacy && !Array.isArray(legacy.courses)) throw new Error('学习记录格式无效。');
  return {
    ...(legacy || { courses: [], activeCourseId: null }),
    cards: [], notes: [], questions: [], tasks: [], version: WORKSPACE_VERSION, profileId,
    settings: { ...DEFAULT_SETTINGS },
    activity: {},
    checkIns: [],
  };
}

export function tagsFrom(value) {
  return [...new Set(String(value ?? '').split(/[,，;；]/).map(tag => tag.trim()).filter(Boolean))];
}

export function matchesItem(item, search, subject) {
  if (subject && item.subject !== subject) return false;
  const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = [item.title, item.body, item.subject, item.front, item.back, item.prompt, item.answer, item.explanation, ...(item.tags || [])]
    .filter(Boolean).join('\n').toLocaleLowerCase();
  return words.every(word => haystack.includes(word));
}

export function noteContent({ title, body, subject, tags }) {
  return { title, body, subject, tags };
}

export function sameNoteContent(first, second) {
  return Boolean(first && second && first.title === second.title && first.body === second.body
    && first.subject === second.subject && Array.isArray(first.tags) && Array.isArray(second.tags)
    && first.tags.length === second.tags.length
    && first.tags.every((tag, index) => tag === second.tags[index]));
}

export function dueCards(cards, today) {
  return cards.filter(card => card.dueOn <= today).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

export function reviewCard(card, rating, now = new Date()) {
  let { interval, repetitions, ease } = card;
  switch (rating) {
    case 'again':
      interval = 1;
      repetitions = 0;
      ease = Math.max(1.3, ease - 0.2);
      break;
    case 'hard':
      interval = Math.max(2, Math.round(interval * 1.2));
      repetitions += 1;
      ease = Math.max(1.3, ease - 0.15);
      break;
    case 'good':
      interval = interval === 0 ? 3 : Math.max(3, Math.round(interval * ease));
      repetitions += 1;
      break;
    case 'easy':
      interval = interval === 0 ? 5 : Math.max(5, Math.round(interval * ease * 1.3));
      repetitions += 1;
      ease = Math.min(3.2, ease + 0.15);
      break;
    default:
      throw new Error('未知的复习评分。');
  }
  interval = Math.min(3650, interval);
  return { ...card, interval, repetitions, ease, dueOn: localDate(now, interval), updatedOn: localDate(now), lastRating: rating };
}

export function withActivity(workspace, date, key) {
  const day = workspace.activity[date] || { cards: 0, questions: 0 };
  return { ...workspace, activity: { ...workspace.activity, [date]: { ...day, [key]: day[key] + 1 } } };
}

export function isWrong(question) {
  return question.attempts.at(-1)?.result === 'wrong';
}

export function questionDraftVersion(question) {
  return { draft: question.draft, attemptCount: question.attempts.length };
}

export function sameQuestionDraft(question, version) {
  return question.draft === version.draft && question.attempts.length === version.attemptCount;
}

export function isTaskDue(task, today) {
  return !task.completedOn && task.dueOn <= today;
}

export function streak(checkIns, now = new Date()) {
  const dates = new Set(checkIns);
  let offset = dates.has(localDate(now)) ? 0 : -1;
  let count = 0;
  while (dates.has(localDate(now, offset))) {
    count += 1;
    offset -= 1;
  }
  return count;
}

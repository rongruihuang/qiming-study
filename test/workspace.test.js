import assert from 'node:assert/strict';
import { test } from 'node:test';
import Papa from 'papaparse';
import { assistantRequest } from '../src/assistant.js';
import {
  dueCards, isWrong, matchesItem, newEntity, reviewCard, streak, upgradeWorkspace, withActivity,
} from '../src/library.js';
import { lastOpenedLesson, listLessons, rememberLesson, submitReview } from '../src/study.js';
import { legacyExampleWorkspace, sampleWorkspace } from './fixtures/exampleWorkspace.js';
import { addImported, csvCards, decodeBackup, encodeBackup, exportCards, materialItems, restoreWorkspace, summarizeWorkspaceMerge } from '../src/transfer.js';
import { findWorkspaceMergeConflicts } from '../src/backupConflicts.js';

const now = new Date(2026, 10, 24, 16);
const today = '2026-11-24';

test('migrates an existing course and all lesson state without rewriting it', () => {
  const old = sampleWorkspace(now);
  const entry = listLessons(old.courses[0])[0];
  entry.lesson.notes = '用户的旧笔记';
  entry.lesson.review = submitReview(entry.lesson, 'known', now).review;
  const upgraded = upgradeWorkspace(old, 'local', now);
  assert.deepEqual(upgraded.courses, old.courses);
  assert.equal(upgraded.activeCourseId, old.activeCourseId);
  assert.deepEqual(upgraded.cards, []);
  assert.equal(upgraded.version, 2);
  assert.deepEqual(upgradeWorkspace(upgraded, 'local', now), upgraded);
});

test('remembers the actual lesson opened without changing the course selection or completing it', () => {
  const original = legacyExampleWorkspace(now);
  const course = original.courses[0];
  const workspace = { ...original, activeCourseId: 'other', courses: [...original.courses, { id: 'other', chapters: [] }] };
  const [, firstUnfinished, secondUnfinished] = listLessons(course);
  assert.equal(lastOpenedLesson(workspace.courses, workspace.lastLesson), null);
  const opened = rememberLesson(workspace, course.id, secondUnfinished.lesson.id);
  assert.equal(opened.courses, workspace.courses);
  assert.equal(opened.activeCourseId, 'other');
  const resumed = lastOpenedLesson(opened.courses, opened.lastLesson);
  assert.equal(resumed.lesson, secondUnfinished.lesson);
  assert.equal(resumed.lesson.completedOn, null);
  assert.equal(resumed.course, course);
  assert.equal(listLessons(course).find(({ lesson }) => !lesson.completedOn).lesson, firstUnfinished.lesson);
  assert.equal(rememberLesson(opened, course.id, secondUnfinished.lesson.id), opened);
  assert.equal(rememberLesson(opened, 'other', secondUnfinished.lesson.id), opened);
  assert.equal(rememberLesson(opened, course.id, 'missing'), opened);
  assert.equal(lastOpenedLesson(opened.courses, { ...opened.lastLesson, courseId: 'other' }), null);
});

test('backup restore keeps a valid last lesson and still accepts older backups without one', () => {
  const original = legacyExampleWorkspace(now);
  const course = original.courses[0];
  const [, first, second] = listLessons(course);
  const local = rememberLesson(original, course.id, first.lesson.id);
  const incoming = rememberLesson(original, course.id, second.lesson.id);
  const backup = decodeBackup(encodeBackup(incoming, now));
  assert.deepEqual(backup, incoming);
  assert.deepEqual(restoreWorkspace(local, backup, 'replace').lastLesson, incoming.lastLesson);
  assert.deepEqual(restoreWorkspace(local, backup, 'merge').lastLesson, local.lastLesson);
  assert.deepEqual(restoreWorkspace(original, backup, 'merge').lastLesson, incoming.lastLesson);
  const collided = { ...original, courses: [{ ...course, chapters: [] }] };
  assert.equal(restoreWorkspace(collided, backup, 'merge').lastLesson, undefined);
  assert.equal(restoreWorkspace(local, decodeBackup(encodeBackup(original, now)), 'replace').lastLesson, undefined);
  assert.throws(() => decodeBackup(encodeBackup({ ...incoming, lastLesson: { courseId: course.id, lessonId: 'missing' } })), /无效记录/);
});

test('schedules flashcards by rating and adapts to past reviews', () => {
  const card = newEntity('cards', { front: '问', back: '答', subject: '主题', tags: [] }, today);
  assert.deepEqual(dueCards([card], today), [card]);
  assert.equal(reviewCard(card, 'again', now).dueOn, '2026-11-25');
  assert.equal(reviewCard(card, 'hard', now).dueOn, '2026-11-26');
  const good = reviewCard(card, 'good', now);
  assert.equal(good.dueOn, '2026-11-27');
  assert.equal(reviewCard(card, 'easy', now).dueOn, '2026-11-29');
  assert.ok(reviewCard(good, 'good', new Date(2026, 10, 27)).interval > good.interval);
  const reset = reviewCard(good, 'again', new Date(2026, 10, 27));
  assert.equal(reset.repetitions, 0);
  assert.ok(reset.ease < good.ease);
  assert.deepEqual(dueCards([good], today), []);
});

test('classifies wrong answers, searches tags, and counts study goals and check-ins', () => {
  const question = newEntity('questions', { prompt: '求极限', answer: '零', subject: '数学', tags: ['考研'] }, today);
  question.attempts.push({ on: today, result: 'wrong', response: '一', reason: '分母看错' });
  assert.equal(isWrong(question), true);
  assert.equal(matchesItem(question, '求极限 考研', '数学'), true);
  assert.equal(matchesItem(question, '考研', '英语'), false);
  question.attempts.push({ on: today, result: 'correct', response: '零', reason: '' });
  assert.equal(isWrong(question), false);
  const workspace = upgradeWorkspace(null, 'test', now);
  const tracked = withActivity(withActivity(workspace, today, 'cards'), today, 'questions');
  assert.deepEqual(tracked.activity[today], { cards: 1, questions: 1 });
  assert.equal(streak(['2026-11-22', '2026-11-23', today], now), 3);
  assert.equal(streak(['2026-11-20', '2026-11-23'], now), 1);
});

test('imports quoted CSV, multiline text, and Markdown blocks', () => {
  const result = csvCards('"front","back","subject","tags"\r\n"a,b","one\ntwo","英语","a,b"\r\nmissing,,', '默认');
  assert.deepEqual(result, { items: [{ front: 'a,b', back: 'one\ntwo', subject: '英语', tags: ['a', 'b'] }], skipped: 1 });
  assert.deepEqual(csvCards(exportCards(result.items), '默认').items, result.items);
  assert.throws(() => csvCards('"unterminated,back', '主题'), /引号/);
  assert.equal(materialItems('Q: 一？\nA: 1\nQ: 二？\nA: 2', 'questions', '数学').length, 2);
  assert.equal(materialItems('名词：解释。\n短语：另一条。', 'cards', '英语').length, 2);
  const notes = materialItems('# 第一篇\n\n## 内容\n\n- 项目\n\n# 第二篇\n\n其他', 'notes', '读书');
  assert.equal(notes.length, 2);
  assert.match(notes[0].body, /^## 内容/);
});

test('round-trips formula-prefixed card fields while protecting the exported CSV', () => {
  const cards = [
    { front: '-3 属于哪一类数？', back: '=2+2\n第二行', subject: '+数学', tags: ['@入门', "'-复习"] },
    { front: "'-3 是整数", back: "'=2+2", subject: "'+数学", tags: ["'@入门"] },
  ];
  const csv = exportCards(cards);
  assert.deepEqual(csvCards(csv, '默认'), { items: cards, skipped: 0 });
  const [header, first, second] = Papa.parse(csv).data;
  assert.deepEqual(header.slice(0, 4), ['front', 'back', 'subject', 'tags']);
  assert.deepEqual(first.slice(0, 4), ["'-3 属于哪一类数？", "'=2+2\n第二行", "'+数学", "'@入门,'-复习"]);
  assert.deepEqual(second.slice(0, 4), ["'-3 是整数", "'=2+2", "'+数学", "'@入门"]);
});

test('preserves literal apostrophes in CSV files without escape metadata', () => {
  const card = { front: "'-3 是整数", back: "'=2+2", subject: '数学', tags: [] };
  const row = "'-3 是整数,'=2+2,数学,";
  for (const header of ['', 'front,back,subject,tags\r\n']) {
    assert.deepEqual(csvCards(header + row, '默认'), { items: [card], skipped: 0 });
  }
});

test('deduplicates repeated imports and round-trips complete, validated backups', () => {
  let workspace = upgradeWorkspace(null, 'local', now);
  const available = [{ front: 'front', back: 'back', subject: '英语', tags: [] }];
  const imported = addImported(workspace, 'cards', [...available, ...available]);
  assert.equal(imported.count, 1);
  assert.equal(addImported(imported.workspace, 'cards', available).count, 0);
  workspace = withActivity(imported.workspace, today, 'cards');
  workspace.checkIns = [today];
  const decoded = decodeBackup(encodeBackup(workspace, now));
  assert.deepEqual(decoded, workspace);
  const blank = upgradeWorkspace(null, 'new-profile', now);
  assert.equal(restoreWorkspace(blank, decoded, 'replace').profileId, 'new-profile');
  assert.equal(restoreWorkspace(workspace, decoded, 'merge').cards.length, workspace.cards.length);
  assert.throws(() => decodeBackup('{"format":"qiming-workspace","version":2,"workspace":{}}'), /无效记录/);
  const corrupted = { ...workspace, cards: [{ ...workspace.cards[0], dueOn: '2026-02-30' }] };
  assert.throws(() => decodeBackup(encodeBackup(corrupted)), /无效记录/);
});

test('backup merge counts additions, keeps matching records, and skips an unchanged write', () => {
  const base = upgradeWorkspace(null, 'backup-merge', now);
  const saved = newEntity('notes', { title: '本机标题', body: '本机正文', subject: '主题', tags: [] }, today);
  const incomingNote = newEntity('notes', { title: '另一篇', body: '新正文', subject: '主题', tags: [] }, today);
  const current = { ...base, notes: [saved], activity: { [today]: { cards: 4, questions: 1 } } };
  const incoming = { ...base, notes: [{ ...saved, title: '备份标题' }, incomingNote],
    activity: { [today]: { cards: 2, questions: 3 } }, checkIns: [today] };
  const preview = summarizeWorkspaceMerge(current, incoming);
  const merged = restoreWorkspace(current, incoming, 'merge');
  assert.deepEqual(preview.notes, { added: 1, kept: 1 });
  assert.deepEqual(summarizeWorkspaceMerge(current, incoming, merged), preview);
  assert.deepEqual(merged.notes, [saved, incomingNote]);
  assert.deepEqual(merged.activity[today], { cards: 4, questions: 3 });
  assert.deepEqual(merged.checkIns, [today]);
  assert.equal(restoreWorkspace(merged, incoming, 'merge'), merged);
});

test('backup conflict review compares meaningful fields and binary attachment contents', async () => {
  const local = legacyExampleWorkspace(now);
  const currentLesson = local.courses[0].chapters[0].lessons[0];
  const attachment = { id: 'same-file', name: '合成示意.png', kind: 'image', mime: 'image/png' };
  currentLesson.attachments = [{ ...attachment, blob: new Blob([Uint8Array.of(1, 2, 3)]) }];
  const backup = structuredClone(local);
  const backupLesson = backup.courses[0].chapters[0].lessons[0];
  backupLesson.attachments = [{ ...attachment, bytes: Uint8Array.of(1, 2, 3).buffer }];
  backup.cards[0].updatedOn = '2026-11-25';
  backup.notes[0].provenance = { kind: 'assistant', sources: [] };
  local.notes[0].provenance = { sources: [], kind: 'assistant' };
  assert.deepEqual(await findWorkspaceMergeConflicts(local, backup), []);

  backupLesson.attachments[0].bytes = Uint8Array.of(1, 2, 4).buffer;
  backupLesson.notes = '不同的小节正文';
  backup.notes[0].body = '不同的知识库正文';
  backup.cards[0].dueOn = '2026-11-25';
  backup.questions[0].attempts.push({ on: '2026-11-25', result: 'wrong', response: '草稿', reason: '' });
  backup.cards.push(newEntity('cards', { front: '全新', back: '备份独有', subject: '主题', tags: [] }, today));
  const conflicts = await findWorkspaceMergeConflicts(local, backup);
  assert.deepEqual(conflicts.map(({ type, fields }) => [type, fields]), [
    ['courses', ['学习笔记', '课程附件']],
    ['cards', ['复习安排']],
    ['notes', ['正文']],
    ['questions', ['练习记录']],
  ]);
  assert.equal(conflicts[0].lessons[0].title, currentLesson.title);
  await assert.rejects(findWorkspaceMergeConflicts(local, backup, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('assistant prepares requests for every mode without a provider', () => {
  for (const action of ['explain', 'summary', 'questions', 'cards']) {
    const request = assistantRequest(action, '学习我的课程');
    assert.equal(request.mode, 'api');
    assert.match(request.prompt, /学习我的课程/);
  }
  assert.throws(() => assistantRequest('explain', ''), /学习材料/);
});

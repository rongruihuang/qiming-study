import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexedDB } from 'fake-indexeddb';
import { newEntity } from '../src/library.js';
import { openReviewRound } from '../src/reviewRounds.js';
import { rememberLesson, STORAGE_KEY, updateLesson } from '../src/study.js';
import { sampleWorkspace } from './fixtures/exampleWorkspace.js';

test('IndexedDB migration, atomic updates, persistent reopen, and profile isolation', async t => {
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, value: undefined });
  const legacy = sampleWorkspace(new Date(2026, 10, 24));
  legacy.courses[0].chapters[0].lessons[0].notes = '原来的学习材料';
  let interruptedCleanup = false;
  let journalFull = false;
  const storage = {
    [STORAGE_KEY]: JSON.stringify(legacy),
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) {
      if (journalFull) throw new DOMException('测试用同步日志已满', 'QuotaExceededError');
      this[key] = value;
    },
    removeItem(key) {
      if (interruptedCleanup) throw new Error('清理中断');
      delete this[key];
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  const { loadProfile, commitProfile, saveNote, saveLessonEdit, saveReviewSubmission, hasProfileRestorePoint,
    replaceProfile, restoreProfilePoint, WorkspaceEditConflict } = await import('../src/storage.js');
  const first = await loadProfile();
  assert.deepEqual(first.courses, legacy.courses);
  const [course] = legacy.courses;
  const lessonId = course.chapters[0].lessons[2].id;
  await Promise.all([
    commitProfile(current => ({ ...current, checkIns: [...current.checkIns, '2026-11-24'] })),
    commitProfile(current => ({ ...current, checkIns: [...current.checkIns, '2026-11-25'] })),
    commitProfile(current => rememberLesson(current, course.id, lessonId)),
  ]);
  const reopened = await loadProfile();
  assert.deepEqual(reopened.checkIns, ['2026-11-24', '2026-11-25']);
  assert.deepEqual(reopened.courses, legacy.courses);
  assert.deepEqual(reopened.lastLesson, { courseId: course.id, lessonId });
  assert.deepEqual((await loadProfile('separate')).courses, []);
  assert.equal((await loadProfile('separate')).lastLesson, undefined);
  await assert.rejects(commitProfile(() => { throw new Error('失败测试'); }), /失败测试/);
  assert.deepEqual((await loadProfile()).checkIns, reopened.checkIns);

  const values = { title: '新笔记', body: '新正文', subject: '测试', tags: [] };
  interruptedCleanup = true;
  const withNote = await saveNote(null, values);
  const [note] = withNote.notes;
  await Promise.all([
    saveNote(note.id, { ...values, title: '已修改' }),
    commitProfile(current => ({ ...current, checkIns: [...current.checkIns, '2026-11-26'] })),
  ]);
  interruptedCleanup = false;
  const recovered = await loadProfile();
  assert.equal(recovered.notes.length, 1);
  assert.equal(recovered.notes[0].title, '已修改');
  assert.equal(recovered.checkIns.at(-1), '2026-11-26');
  assert.equal(recovered.appliedEditIds, undefined);
  assert.deepEqual(Object.keys(storage), [STORAGE_KEY, 'getItem', 'setItem', 'removeItem']);

  await t.test('replacement and recovery are atomic, isolated, and preserve attachment bytes', async () => {
    assert.equal(await hasProfileRestorePoint(), false);
    await assert.rejects(restoreProfilePoint(), /没有可用的恢复点/);
    const blob = new Blob(['attachment']);
    const chapter = course.chapters[0];
    await commitProfile(current => updateLesson(current, course.id, chapter.id, lessonId, lesson => ({
      ...lesson, attachments: [{ id: 'asset', name: '课件.png', kind: 'image', mime: 'image/png', blob }],
    })));
    const other = await loadProfile('separate');
    await replaceProfile({ ...other, appliedEditIds: false });
    assert.equal(await hasProfileRestorePoint(), true);
    assert.equal(await hasProfileRestorePoint('separate'), false);
    assert.deepEqual((await loadProfile()).courses, []);
    await assert.rejects(replaceProfile({ ...other, invalid: () => {} }), { name: 'DataCloneError' });
    assert.deepEqual((await loadProfile()).courses, []);
    const restored = await restoreProfilePoint();
    assert.equal(restored.notes[0].title, '已修改');
    assert.equal(await restored.courses[0].chapters[0].lessons[2].attachments[0].blob.text(), 'attachment');
    assert.equal((await loadProfile()).lastLesson.lessonId, lessonId);
    assert.deepEqual((await restoreProfilePoint()).courses, []);
  });

  await t.test('an unavailable synchronous journal still allows normal IndexedDB saves', async () => {
    journalFull = true;
    try {
      const chapter = course.chapters[0];
      const [lesson] = chapter.lessons;
      await commitProfile(current => ({ ...current, courses: legacy.courses, activeCourseId: course.id }), 'separate');
      await saveNote(null, { ...values, title: '日志已满时新增的笔记' }, 'separate');
      await saveLessonEdit({ course, chapter, lesson }, { kind: 'lessonNotes', notes: '日志已满时保存的小节' }, 'separate');
      assert.equal((await loadProfile('separate')).notes[0].title, '日志已满时新增的笔记');
      assert.equal((await loadProfile('separate')).courses[0].chapters[0].lessons[0].notes, '日志已满时保存的小节');
    } finally { journalFull = false; }
  });

  await t.test('journaled lesson edits with the same base cannot overwrite one another', async () => {
    const chapter = course.chapters[0];
    const [lesson] = chapter.lessons;
    const entry = { course, chapter, lesson };
    const profile = 'lesson-edit-race';
    await commitProfile(current => ({ ...current, courses: legacy.courses, activeCourseId: course.id }), profile);
    const edit = { kind: 'lessonNotes', expectedNotes: lesson.notes };
    const results = await Promise.allSettled([
      saveLessonEdit(entry, { ...edit, notes: '第一个改动' }, profile),
      saveLessonEdit(entry, { ...edit, notes: '第二个改动' }, profile),
    ]);
    assert.equal(results[0].status, 'fulfilled');
    assert.equal(results[1].status, 'rejected');
    assert.ok(results[1].reason instanceof WorkspaceEditConflict);
    assert.equal(results[1].reason.workspace.courses[0].chapters[0].lessons[0].notes, '第一个改动');
    assert.equal((await loadProfile(profile)).courses[0].chapters[0].lessons[0].notes, '第一个改动');
    assert.equal(Object.keys(storage).some(key => key.startsWith(`qiming-workspace-edit:${profile}:`)), false);
  });

  await t.test('knowledge notes compare the content of the last observed revision', async () => {
    const profile = 'note-edit-race';
    const created = await saveNote(null, values, profile);
    const [base] = created.notes;
    await saveNote(base.id, { ...values, tags: ['变更'] }, profile, base);
    await assert.rejects(saveNote(base.id, { ...values, body: '过期草稿' }, profile, base), WorkspaceEditConflict);
    const [current] = (await loadProfile(profile)).notes;
    assert.deepEqual(current.tags, ['变更']);
    assert.equal(current.body, values.body);
    await saveNote(current.id, { ...values, tags: current.tags, body: '核对后合并的草稿' }, profile, current);
    assert.equal((await loadProfile(profile)).notes[0].body, '核对后合并的草稿');
  });

  await t.test('duplicate round submissions and journal replay commit the schedule, activity, and progress once', async t => {
    const profile = 'review-journal-race';
    const now = new Date(2026, 11, 3, 12);
    const today = '2026-12-03';
    t.mock.method(Date, 'now', () => now.getTime());
    const card = newEntity('cards', { front: '数列的极限？', back: '0', subject: '数学', tags: [] }, today);
    const initial = { ...await loadProfile(profile), cards: [card] };
    const { workspace, round } = openReviewRound(initial, {
      type: 'cards', ids: [card.id], scope: 'all', path: '/cards/review',
    }, now);
    await commitProfile(() => workspace, profile);
    const journalKey = key => key.startsWith(`qiming-workspace-edit:${profile}:`);
    interruptedCleanup = true;
    try {
      const submissions = await Promise.all([
        saveReviewSubmission(round, card.id, { rating: 'good' }, undefined, profile),
        saveReviewSubmission(round, card.id, { rating: 'good' }, undefined, profile),
      ]);
      assert.equal(submissions.filter(result => result.recorded).length, 1);
      assert.equal(Object.keys(storage).filter(journalKey).length, 2);
    } finally { interruptedCleanup = false; }

    const reopened = await loadProfile(profile);
    assert.deepEqual(reopened.cards, [{ ...card, dueOn: '2026-12-06', interval: 3, repetitions: 1, lastRating: 'good' }]);
    assert.deepEqual(reopened.activity, { [today]: { cards: 1, questions: 0 } });
    const [savedRound] = reopened.reviewRounds;
    assert.equal(savedRound.id, round.id);
    assert.equal(savedRound.index, 1);
    assert.equal(savedRound.completed, 1);
    assert.equal(Object.keys(storage).some(journalKey), false);
    assert.deepEqual(await loadProfile(profile), reopened);
  });
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newEntity, questionDraftVersion, upgradeWorkspace } from '../src/library.js';
import { applyReviewSubmission, nextReviewItem, openReviewRound, pendingReviewRounds,
  recordQuestionAttempt, reviewRoundHref } from '../src/reviewRounds.js';
import { decodeBackup, encodeBackup } from '../src/transfer.js';

const now = new Date(2026, 11, 3, 12);
const tomorrow = new Date(2026, 11, 4, 12);
const today = '2026-12-03';
const nextDay = '2026-12-04';
const blank = upgradeWorkspace(null, 'review-round-test', now);

function card(id, dueOn = today) {
  return newEntity('cards', { id, dueOn, subject: '数学', tags: [], front: id, back: '0' }, today);
}

function question(id, draft = '', attempts = []) {
  return newEntity('questions', { id, draft, attempts, subject: '数学', tags: [], prompt: id, answer: '0' }, today);
}

test('card rounds keep requested order, exclude future cards, and resume the same scope', () => {
  const first = card('first');
  const second = card('second', '2026-12-02');
  const future = card('future', nextDay);
  const initial = { ...blank, cards: [first, future, second] };
  const options = { type: 'cards', scope: 'math', path: '/cards/review', ids: ['second', 'future', 'missing', 'first', 'second'] };
  assert.deepEqual(pendingReviewRounds(initial, 'cards', today), []);
  assert.deepEqual(openReviewRound(initial, { ...options, ids: ['missing', 'future'] }, now), { workspace: initial, round: null });

  const { workspace, round } = openReviewRound(initial, options, now);
  assert.deepEqual(round.entries, [{ id: 'second', version: '2026-12-02' }, { id: 'first', version: today }]);
  assert.equal(reviewRoundHref(round), `#/cards/review?round=${round.id}`);
  assert.deepEqual(nextReviewItem(round, workspace.cards, today), { item: second, step: 0 });
  assert.deepEqual(nextReviewItem(round, workspace.cards, '2026-12-01'), { item: null, step: 2 });
  assert.deepEqual(pendingReviewRounds(workspace, 'questions', today), []);
  assert.deepEqual(pendingReviewRounds(workspace, 'cards', today), [round]);
  const reopened = openReviewRound(workspace, { ...options, ids: ['first'] }, now);
  assert.equal(reopened.round, round);
  assert.equal(reopened.workspace, workspace);
});

test('a cross-day submission skips deleted and rescheduled cards and records the remaining card once', () => {
  const remaining = card('remaining');
  const rescheduled = card('rescheduled');
  const initial = { ...blank, cards: [card('deleted'), rescheduled, remaining], activity: { [today]: { cards: 2, questions: 1 } } };
  const options = { type: 'cards', scope: 'all', path: '/cards/review', ids: ['deleted', 'rescheduled', 'remaining'] };
  const { workspace, round } = openReviewRound(initial, options, now);
  const changed = { ...workspace, cards: [{ ...rescheduled, dueOn: nextDay }, remaining] };
  assert.deepEqual(nextReviewItem(round, changed.cards, nextDay), { item: remaining, step: 2 });
  const submission = { type: 'cards', roundId: round.id, itemId: remaining.id, submissionId: 'submit-once', values: { rating: 'again' } };
  assert.equal(applyReviewSubmission(initial, submission, tomorrow), initial);
  assert.equal(applyReviewSubmission(changed, { ...submission, type: 'notes' }, tomorrow), changed);
  assert.equal(applyReviewSubmission(changed, { ...submission, roundId: 'missing' }, tomorrow), changed);
  assert.equal(applyReviewSubmission(changed, { ...submission, itemId: rescheduled.id }, tomorrow), changed);
  assert.equal(applyReviewSubmission(changed, { ...submission, values: { rating: 'unknown' } }, tomorrow), changed);

  const saved = applyReviewSubmission(changed, submission, tomorrow);
  assert.deepEqual(saved.cards[0], changed.cards[0]);
  assert.deepEqual(saved.cards[1], { ...remaining, dueOn: '2026-12-05', updatedOn: nextDay, interval: 1, ease: 2.3, lastRating: 'again' });
  assert.deepEqual(saved.activity, { [today]: { cards: 2, questions: 1 }, [nextDay]: { cards: 1, questions: 0 } });
  assert.deepEqual(saved.reviewRounds, [{ ...round, index: 3, completed: 1, lastSubmissionId: 'submit-once' }]);
  assert.equal(applyReviewSubmission(saved, submission, tomorrow), saved);
  assert.deepEqual(pendingReviewRounds(saved, 'cards', nextDay), []);

  const reopened = openReviewRound(saved, { ...options, ids: [rescheduled.id] }, tomorrow);
  assert.notEqual(reopened.round.id, round.id);
  assert.deepEqual(reopened.workspace.reviewRounds, [reopened.round]);
  const restored = decodeBackup(encodeBackup(saved, tomorrow));
  assert.equal(restored.reviewRounds, undefined);
  assert.deepEqual(restored.cards, saved.cards);
  assert.deepEqual(restored.activity, saved.activity);
});

test('wrong-question rounds preserve a newer draft and reject stale or invalid submissions', () => {
  const wrong = { on: '2026-12-02', response: '1', result: 'wrong', reason: '忘了极限' };
  const practiced = question('practiced', '', [wrong]);
  const pending = question('pending', '原草稿', [wrong]);
  const corrected = question('corrected', '', [wrong, { ...wrong, response: '0', result: 'correct' }]);
  const unattempted = question('unattempted');
  const initial = { ...blank, questions: [practiced, pending, corrected, unattempted] };
  const { workspace, round } = openReviewRound(initial, {
    type: 'questions', scope: 'wrong', path: '/questions/wrong', wrongOnly: true,
    ids: [unattempted.id, practiced.id, corrected.id, pending.id],
  }, now);
  assert.deepEqual(round.entries, [{ id: practiced.id, version: 1 }, { id: pending.id, version: 1 }]);

  const revised = { ...pending, draft: '另一页的新草稿' };
  const afterPractice = { ...practiced, attempts: corrected.attempts };
  const changed = { ...workspace, questions: [afterPractice, revised, corrected, unattempted] };
  const values = { result: 'correct', response: '0', reason: '' };
  const submission = { type: 'questions', roundId: round.id, itemId: pending.id, submissionId: 'answer-once',
    values, draftVersion: questionDraftVersion(pending) };
  assert.equal(applyReviewSubmission(changed, { ...submission, itemId: practiced.id }, now), changed);
  for (const invalid of [{ ...values, result: '' }, { ...values, response: null }, { ...values, reason: null }]) {
    assert.equal(applyReviewSubmission(changed, { ...submission, values: invalid }, now), changed);
  }

  const saved = applyReviewSubmission(changed, submission, now);
  assert.deepEqual(saved.questions, [afterPractice, { ...revised, attempts: [wrong, { ...values, on: today }] }, corrected, unattempted]);
  assert.deepEqual(saved.activity[today], { cards: 0, questions: 1 });
  assert.deepEqual(saved.reviewRounds, [{ ...round, index: 2, completed: 1, lastSubmissionId: 'answer-once' }]);
  assert.equal(applyReviewSubmission(saved, submission, now), saved);
});

test('submitting clears only the draft version or the answer already saved by that attempt', () => {
  const original = question('draft', '原草稿');
  const persisted = { ...original, draft: '已保存答案' };
  const values = { result: 'correct', response: persisted.draft, reason: '' };
  const workspace = { ...blank, questions: [persisted] };
  for (const base of [original, persisted]) {
    const saved = recordQuestionAttempt(workspace, persisted, values, questionDraftVersion(base), now);
    assert.equal(saved.questions[0].draft, '');
    assert.deepEqual(saved.questions[0].attempts, [{ ...values, on: today }]);
  }
  const newerAttempt = { ...persisted, attempts: [{ ...values, on: '2026-12-02' }] };
  const newerWorkspace = { ...workspace, questions: [newerAttempt] };
  assert.equal(recordQuestionAttempt(newerWorkspace, newerAttempt, values, questionDraftVersion(original), now).questions[0].draft, persisted.draft);
});

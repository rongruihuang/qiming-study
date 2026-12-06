import { isWrong, RATINGS, reviewCard, sameQuestionDraft, withActivity } from './library.js';
import { localDate, makeId } from './study.js';

const versions = {
  cards: card => card.dueOn,
  questions: question => question.attempts.length,
};

export function reviewRoundHref(round) {
  return `#${round.path}?round=${encodeURIComponent(round.id)}`;
}

export function nextReviewItem(round, items, today) {
  const byId = new Map(items.map(item => [item.id, item]));
  let step = round.index;
  for (; step < round.entries.length; step += 1) {
    const entry = round.entries[step];
    const item = byId.get(entry.id);
    if (item && versions[round.type](item) === entry.version
      && (round.type !== 'cards' || item.dueOn <= today)) return { item, step };
  }
  return { item: null, step };
}

export function pendingReviewRounds(workspace, type, today) {
  return (workspace.reviewRounds ?? []).filter(round => round.type === type && nextReviewItem(round, workspace[type], today).item);
}

export function openReviewRound(workspace, { type, ids, scope, path, label, lesson, returnSearch, wrongOnly }, now = new Date()) {
  const today = localDate(now);
  const rounds = workspace.reviewRounds ?? [];
  const pending = rounds.filter(round => nextReviewItem(round, workspace[round.type], today).item);
  const existing = pending.find(round => round.type === type && round.scope === scope);
  if (existing) return { workspace, round: existing };
  const byId = new Map(workspace[type].map(item => [item.id, item]));
  const entries = [];
  for (const id of new Set(ids)) {
    const item = byId.get(id);
    if (item && (type !== 'cards' || item.dueOn <= today) && (!wrongOnly || isWrong(item))) {
      entries.push({ id, version: versions[type](item) });
    }
  }
  if (!entries.length) return { workspace, round: null };
  const round = { id: makeId(), type, scope, path, label, lesson, returnSearch, entries, index: 0, completed: 0 };
  return { workspace: { ...workspace, reviewRounds: [...pending, round] }, round };
}

export function recordQuestionAttempt(workspace, question, values, draftVersion, now) {
  const day = localDate(now);
  const clearDraft = draftVersion && (sameQuestionDraft(question, draftVersion)
    || (question.attempts.length === draftVersion.attemptCount && question.draft === values.response));
  const updated = {
    ...question, draft: clearDraft ? '' : question.draft, updatedOn: day,
    attempts: [...question.attempts, { ...values, on: day }],
  };
  return withActivity({ ...workspace, questions: workspace.questions.map(item => item.id === question.id ? updated : item) }, day, 'questions');
}

export function applyReviewSubmission(workspace, { type, roundId, itemId, submissionId, values, draftVersion }, now) {
  if (!Object.hasOwn(versions, type)) return workspace;
  const rounds = workspace.reviewRounds ?? [];
  const round = rounds.find(record => record.id === roundId && record.type === type);
  if (!round) return workspace;
  const day = localDate(now);
  const { item, step } = nextReviewItem(round, workspace[type], day);
  if (!item || item.id !== itemId) return workspace;

  let updated;
  if (type === 'cards') {
    if (!RATINGS.some(rating => rating.id === values?.rating)) return workspace;
    const card = reviewCard(item, values.rating, now);
    updated = withActivity({ ...workspace, cards: workspace.cards.map(saved => saved.id === card.id ? card : saved) }, day, 'cards');
  } else {
    if (!['correct', 'wrong'].includes(values?.result) || typeof values.response !== 'string' || typeof values.reason !== 'string') return workspace;
    updated = recordQuestionAttempt(workspace, item, values, draftVersion, now);
  }
  const advanced = { ...round, index: step + 1, completed: round.completed + 1, lastSubmissionId: submissionId };
  return { ...updated, reviewRounds: [...rounds.filter(record => record.id !== round.id), advanced] };
}

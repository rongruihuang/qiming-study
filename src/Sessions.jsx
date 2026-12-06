import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, CircleHelp, Layers3 } from 'lucide-react';
import { CardText } from './StudyFields.jsx';
import { Button, Empty, MathText, PageHeading } from './ui.jsx';
import { questionDraftVersion, RATINGS, sameQuestionDraft } from './library.js';
import { DraftRecovery, DraftStorageNotice, useEditorDraft, useStoredDrafts } from './DraftRecovery.jsx';
import { nextReviewItem } from './reviewRounds.js';
import { LessonSourceLinks } from './LessonSourceLinks.jsx';

function SessionComplete({ title, children, returnLabel, onExit }) {
  const todayLink = useRef(null);
  useEffect(() => { todayLink.current?.focus(); }, []);
  return <div className="panel"><Empty icon={Check} title={title}
    action={<div className="study-actions">
      <a ref={todayLink} href="#/" className="button button-primary">返回今日学习</a>
      <Button variant="secondary" onClick={onExit}>{returnLabel}</Button>
    </div>}>{children}</Empty></div>;
}

function FlashAttempt({ card, courses, onRate }) {
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const flipButton = useRef(null);
  const firstRating = useRef(null);
  useEffect(() => { (flipped ? firstRating : flipButton).current?.focus(); }, [flipped]);

  async function record(rating) {
    setBusy(true);
    if (await onRate(rating) !== 'recorded') setBusy(false);
  }

  return <section className="panel content-panel session-card">
    <div className="session-topic"><Layers3 size={20} aria-hidden="true" /> {card.subject}</div>
    <div className="flash-front"><CardText value={card.front} media={card.media} /></div>
    <LessonSourceLinks item={card} courses={courses} />
    {flipped ? <>
      <div className="flash-back"><CardText value={card.back} media={card.media} /></div>
      <div className="rating-grid" aria-label="掌握程度">
        {RATINGS.map(({ id, label }, index) => <Button key={id} ref={index === 0 ? firstRating : undefined} variant={id === 'good' ? 'primary' : 'secondary'}
          disabled={busy} onClick={() => record(id)}>{label}</Button>)}
      </div>
    </> : <Button ref={flipButton} className="fit-button" onClick={() => setFlipped(true)}>翻面看答案</Button>}
  </section>;
}

export function FlashSession({ round, cards, courses, today, onExit, returnLabel = '返回闪卡', onRate }) {
  const { item: current, step } = nextReviewItem(round, cards, today);
  return <>
    <PageHeading title="复习闪卡" guide="cardSession" actions={current && <Button variant="secondary" onClick={onExit}>退出复习</Button>}>
      {current && `${step + 1} / ${round.entries.length} 张`}
    </PageHeading>
    {current ? <FlashAttempt key={current.id} card={current} courses={courses} onRate={rating => onRate(current.id, { rating })} />
      : <SessionComplete title="这一轮复习完成" returnLabel={returnLabel} onExit={onExit}>
      本轮已复习 {round.completed} 张闪卡。
    </SessionComplete>}
  </>;
}

function QuestionAttempt({ question, courses, onDraft, onResult }) {
  const { draft: editedDraft, setDraft: setEditedDraft, restoreDraft, unavailable } = useEditorDraft('question', question.id);
  const recoverable = useStoredDrafts(question.kind === 'open' ? 'question' : null, question.id);
  const [selected, setSelected] = useState(null);
  const [revealed, setRevealed] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const prompt = useRef(null);
  const solution = useRef(null);
  const savingDraft = useRef(false);
  useEffect(() => { (revealed ? solution : prompt).current?.focus(); }, [revealed]);
  const choice = question.kind === 'choice';
  const automatic = selected === question.correctIndex ? 'correct' : 'wrong';
  const previous = question.attempts.at(-1);
  const draft = editedDraft?.text ?? question.draft;
  const draftChanged = draft !== question.draft;
  const draftConflict = draftChanged && !sameQuestionDraft(question, editedDraft.base);

  async function persistDraft(version = editedDraft?.base) {
    if (!version || !draftChanged || savingDraft.current) return;
    savingDraft.current = true;
    try {
      if (await onDraft(question.id, draft, version)) {
        setEditedDraft(current => {
          if (current === editedDraft) return null;
          if (current && current.base === editedDraft.base) {
            return { ...current, base: { ...version, draft } };
          }
          return current;
        });
      }
    } finally { savingDraft.current = false; }
  }

  async function record(result) {
    setBusy(true);
    const response = choice ? question.options[selected] : draft;
    const version = choice ? undefined : (editedDraft?.base ?? questionDraftVersion(question));
    if (await onResult({ result, response, reason: reason.trim() }, version) === 'recorded') setEditedDraft(null);
    else setBusy(false);
  }

  return <section className="panel content-panel session-card">
    <div className="session-topic"><CircleHelp size={20} /> {question.subject} · {choice ? '单选题' : '主观题'}</div>
    <div ref={prompt} className="question-prompt" tabIndex={-1}><MathText value={question.prompt} /></div>
    <LessonSourceLinks item={question} courses={courses} />
    {choice ? <fieldset className="choice-list" disabled={revealed}>
      <legend className="sr-only">选择答案</legend>
      {question.options.map((option, index) => <label key={index}>
        <input type="radio" name="choice" checked={selected === index} onChange={() => setSelected(index)} />
        <MathText value={option} />
      </label>)}
    </fieldset> : <>
      {!editedDraft && !busy && <DraftRecovery records={recoverable.filter(record => record.data.text !== question.draft
        && !question.attempts.slice(record.data.base.attemptCount).some(attempt => attempt.response === record.data.text))}
        onRestore={restoreDraft} />}
      <DraftStorageNotice unavailable={unavailable} />
      <label className="answer-draft">你的答案或草稿<textarea value={draft} readOnly={busy}
        onChange={event => {
          const text = event.target.value;
          setEditedDraft(text === question.draft ? null : { text, base: draftChanged ? editedDraft.base : questionDraftVersion(question) });
        }}
        onBlur={() => { if (!draftConflict) void persistDraft(); }} rows={4} maxLength={16000} /></label>
      {draftConflict && <div className="info-callout">
        <p role="status">这道题的草稿或作答记录已更新。当前输入可继续作为本次答案提交。</p>
        <details className="recall-notes">
          <summary>查看已保存的草稿 <ChevronDown size={16} aria-hidden="true" /></summary>
          <div className="note-conflict-preview">{question.draft || '已保存的草稿为空。'}</div>
        </details>
        <div className="study-actions">
          <Button variant="secondary" disabled={busy} onClick={() => setEditedDraft(null)}>采用已保存的草稿</Button>
          <Button variant="secondary" disabled={busy} onClick={() => persistDraft(questionDraftVersion(question))}>保存当前草稿</Button>
        </div>
      </div>}
    </>}
    {question.hint && <details className="session-hint"><summary>看提示 <ChevronDown size={16} /></summary><MathText value={question.hint} /></details>}
    {previous?.result === 'wrong' && previous.reason && revealed && <p className="info-callout">上次错因 {previous.reason}</p>}
    {!revealed ? <Button className="fit-button" disabled={choice && selected === null} onClick={() => setRevealed(true)}>{choice ? '核对答案' : '查看答案与解析'}</Button> :
      <div ref={solution} className="question-solution" tabIndex={-1}>
        {choice && <span className={`pill ${automatic === 'correct' ? 'pill-green' : 'pill-warm'}`}>{automatic === 'correct' ? '回答正确' : '答错了'}</span>}
        <strong>参考答案</strong><MathText value={question.answer} />
        {question.explanation && <><strong>解析</strong><MathText value={question.explanation} /></>}
        {(!choice || automatic === 'wrong') && <label>错因或卡点 <span className="optional">选填</span><input value={reason} onChange={event => setReason(event.target.value)} maxLength={500} /></label>}
        <div className="study-actions">
          {choice ? <Button disabled={busy} onClick={() => record(automatic)}>保存结果</Button> : <>
            <Button variant="secondary" disabled={busy} onClick={() => record('wrong')}>记入错题本</Button>
            <Button disabled={busy} onClick={() => record('correct')}><Check size={16} /> 会做</Button>
          </>}
        </div>
      </div>}
  </section>;
}

export function QuestionSession({ round, questionId, questions, courses, today, onExit, returnLabel = '返回题库', onRecord, onDraft }) {
  const [finished, setFinished] = useState(false);
  const { item: current, step } = round ? nextReviewItem(round, questions, today)
    : { item: !finished && questions.find(item => item.id === questionId), step: 0 };
  const completed = round?.completed ?? Number(finished);
  return <>
    <PageHeading title="练习题目" guide="questionSession" actions={current && <Button variant="secondary" onClick={onExit}>退出练习</Button>}>
      {current && `${step + 1} / ${round?.entries.length ?? 1} 道`}
    </PageHeading>
    {!current ? <SessionComplete title="这一轮练习完成" returnLabel={returnLabel} onExit={onExit}>
      本轮已完成 {completed} 道题。
    </SessionComplete> :
      <QuestionAttempt key={current.id} question={current} courses={courses} onDraft={onDraft} onResult={async (values, version) => {
        const result = await onRecord(current.id, values, version);
        if (!round && result === 'recorded') setFinished(true);
        return result;
      }} />}
  </>;
}

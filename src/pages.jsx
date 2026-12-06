import React, { useRef, useState } from 'react';
import {
  BookOpen, CalendarCheck, Check, ChevronDown, ChevronUp, CircleCheck,
  Clock3, ExternalLink, FileText, History, Layers3, ListChecks, Pencil, Play, Plus, Sparkles, Trash2, Upload,
} from 'lucide-react';
import { Button, DateChip, Empty, MathText, PageHeading, PracticeCard } from './ui.jsx';
import { parseBilibiliVideo } from './bilibili.js';
import { formatDate, listLessons, MATERIAL_LIMIT, safeVideo } from './study.js';
import { CoursePicker, DueLabel, IconBox, LessonStatus, ReviewRow } from './CourseOverview.jsx';
import { DeleteCourseDialog } from './CourseManagement.jsx';
import { CourseAttachments, LessonFilesPanel, LessonVideoPlayer } from './CourseMedia.jsx';
import { appendLessonNotes, lessonPlayback, readCourseFiles } from './courseMaterials.js';
import { MarkdownBody } from './StudyFields.jsx';
import { AssistantPanel } from './Assistant.jsx';
import { lessonSource } from './assistant.js';
import { DraftRecovery, DraftStorageNotice, useEditorDraft, useStoredDrafts } from './DraftRecovery.jsx';
import { lessonRef, lessonRefKey, linkedLessonItems } from './lessonLinks.js';
import { dueCards } from './library.js';
import { pendingReviewRounds, reviewRoundHref } from './reviewRounds.js';

function OrderControls({ title, index, count, onMove, onEdit }) {
  return (
    <div className="order-controls">
      <button type="button" className="icon-button" aria-label={`上移${title}`} title="上移" disabled={index === 0} onClick={() => onMove(-1)}><ChevronUp size={18} /></button>
      <button type="button" className="icon-button" aria-label={`下移${title}`} title="下移" disabled={index === count - 1} onClick={() => onMove(1)}><ChevronDown size={18} /></button>
      <button type="button" className="icon-button" aria-label={`编辑${title}`} title="编辑" onClick={onEdit}><Pencil size={16} /></button>
    </div>
  );
}

export function CoursesPage({ courses, course, actions }) {
  const courseTitle = course?.title;
  const [courseToDelete, setCourseToDelete] = useState(null);
  return (
    <>
      <PageHeading title="课程目录" guide="courses" className="courses-heading" actions={<div className="study-actions course-heading-actions">
        <a className="button button-secondary" href="#/courses/import"><Upload size={17} aria-hidden="true" /> 导入课程</a>
        <Button onClick={() => actions.editCourse()}><Plus size={18} aria-hidden="true" /> 新建课程</Button>
      </div>}>
        按章节整理视频、笔记和图片
      </PageHeading>
      <section className="panel course-toolbar" aria-label="课程设置">
        <IconBox icon={BookOpen} />
        <CoursePicker courses={courses} courseId={course?.id} onSelect={actions.selectCourse} />
        {course && <div className="toolbar-actions">
          <Button variant="secondary" aria-label={`编辑课程${courseTitle}`} onClick={() => actions.editCourse(course)}><Pencil size={16} aria-hidden="true" /> 编辑课程</Button>
          <Button variant="secondary" className="button-course-delete" onClick={() => setCourseToDelete(course)}><Trash2 size={16} aria-hidden="true" /> 删除课程</Button>
          <Button onClick={() => actions.editChapter(course)}><Plus size={17} aria-hidden="true" /> 添加章节</Button>
        </div>}
      </section>
      {(!course || course.chapters.length === 0) && (
        <div className="panel"><Empty icon={BookOpen} title={course ? '这门课还没有章节' : '还没有课程'}>
          {course ? '添加章节，或用「导入课程」为这门课添加学习资料。' : '新建课程，或直接导入已有的学习资料。'}
        </Empty></div>
      )}
      <div className="course-chapters">
        {course?.chapters.map((chapter, chapterIndex) => (
          <section className="panel course-chapter" key={chapter.id}>
            <div className="course-chapter-head">
              <IconBox icon={BookOpen} />
              <div className="row-copy">
                <span>第 {chapterIndex + 1} 章</span>
                <h2>{chapter.title}</h2>
              </div>
              <OrderControls title={chapter.title} index={chapterIndex} count={course.chapters.length}
                onMove={step => actions.moveChapter(course.id, chapter.id, step)}
                onEdit={() => actions.editChapter(course, chapter)} />
              <Button variant="soft" className="button-compact" onClick={() => actions.editLesson(course, chapter)}><Plus size={16} aria-hidden="true" /> 添加小节</Button>
            </div>
            <ul className="course-lessons">
              {chapter.lessons.map((lesson, lessonIndex) => (
                <li key={lesson.id}>
                  <a href={`#/lesson/${lesson.id}`} className="course-lesson-link">
                    <span className="lesson-order">{lessonIndex + 1}</span>
                    <span className="lesson-row-title">{lesson.title}</span>
                  </a>
                  {lesson.minutes && <span className="small-muted row-duration">{lesson.minutes} 分钟</span>}
                  <LessonStatus completed={lesson.completedOn} />
                  <OrderControls title={lesson.title} index={lessonIndex} count={chapter.lessons.length}
                    onMove={step => actions.moveLesson(course.id, chapter.id, lesson.id, step)}
                    onEdit={() => actions.editLesson(course, chapter, lesson)} />
                </li>
              ))}
            </ul>
            {!chapter.lessons.length && <div className="chapter-empty">添加第一个小节，填写名称和视频链接。</div>}
          </section>
        ))}
      </div>
      {courseToDelete && <DeleteCourseDialog course={courseToDelete} onDelete={actions.deleteCourse} onClose={() => setCourseToDelete(null)} />}
    </>
  );
}

function LessonPracticeLinks({ entry, cards, questions, workspace, today, start }) {
  const [starting, setStarting] = useState(false);
  const lesson = lessonRef(entry);
  const scope = lessonRefKey(lesson);
  const due = dueCards(cards, today);
  const groups = [
    { type: 'cards', path: '/cards', items: due, count: cards.length, icon: Layers3,
      label: '闪卡复习', summary: `${cards.length} 张闪卡 · ${due.length} 张到期`, action: '复习本节闪卡', resume: '继续本节闪卡复习' },
    { type: 'questions', path: '/questions', items: questions, count: questions.length, icon: ListChecks,
      label: '题目练习', summary: `${questions.length} 道题`, action: '练习本节题目', resume: '继续本节题目练习' },
  ].filter(group => group.count);
  if (!groups.length) return null;

  async function begin({ type, path, items, label }) {
    setStarting(true);
    try {
      await start({ type, path, lesson, scope, ids: items.map(item => item.id), label: `${label} · ${entry.lesson.title}` });
    } finally {
      setStarting(false);
    }
  }

  return <div className="lesson-practice-links">
    {groups.map(group => {
      const round = pendingReviewRounds(workspace, group.type, today).find(item => item.scope === scope && item.lesson);
      const Icon = group.icon;
      return <div key={group.type} className="lesson-practice-row">
        <span><Icon size={18} aria-hidden="true" /> {group.summary}</span>
        {round ? <a className="button button-secondary" href={reviewRoundHref(round)}>{group.resume}</a>
          : <Button variant="secondary" disabled={starting || !group.items.length} onClick={() => begin(group)}>{group.action}</Button>}
      </div>;
    })}
  </div>;
}

export function LessonPage({ entry, actions, workspace, today }) {
  const { course, chapter, lesson } = entry;
  const draftTarget = JSON.stringify([course.id, chapter.id, lesson.id]);
  const { draft, setDraft, restoreDraft, unavailable } = useEditorDraft('lesson', draftTarget);
  const recoverable = useStoredDrafts('lesson', draftTarget);
  const [assistantIntent, setAssistantIntent] = useState(null);
  const assistant = useRef(null);
  const [notice, setNotice] = useState(null);
  const [fileNotice, setFileNotice] = useState(null);
  const [openingCardImport, setOpeningCardImport] = useState(false);
  const [writingNotes, setWritingNotes] = useState(false);
  const video = safeVideo(lesson.video);
  const source = lesson.playbackSource;
  const player = lessonPlayback(lesson);
  const resumeAt = player && lesson.playbackPosition?.sourceKey === player.key ? lesson.playbackPosition.seconds : 0;
  const videoLinkLabel = parseBilibiliVideo(video) ? '去 B 站看高清' : '打开原链接';
  const localVideo = lesson.attachments?.some(attachment => attachment.kind === 'video');
  const videoDescription = video || source ? (lesson.minutes ? `${lesson.minutes} 分钟` : '')
    : localVideo ? '在「本地学习资料」中播放' : '还没有视频';
  const notes = draft?.text ?? lesson.notes;
  const changed = notes !== lesson.notes;
  const conflict = changed && draft?.base !== lesson.notes;
  const notesBusy = openingCardImport || writingNotes;
  const linkedCards = linkedLessonItems(workspace.cards, entry, workspace.courses);
  const linkedQuestions = linkedLessonItems(workspace.questions, entry, workspace.courses);

  function openAssistant(action = 'explain') {
    setAssistantIntent({ action });
    assistant.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function saveNotes(expected = draft?.base ?? lesson.notes) {
    if (writingNotes) return false;
    setWritingNotes(true);
    setNotice(null);
    try {
      const saved = await actions.saveLessonNotes(entry, notes, expected);
      if (saved) {
        setDraft(null);
        setNotice({ text: '笔记已保存。' });
      }
      return saved;
    } finally {
      setWritingNotes(false);
    }
  }

  async function openCardImport() {
    if (!notes.trim() || notesBusy || conflict) return;
    setOpeningCardImport(true);
    try {
      if (!changed || await saveNotes()) actions.openCardImport(notes, course.title, lessonRef(entry));
    } finally {
      setOpeningCardImport(false);
    }
  }

  function prepareQuestions() {
    if (!notes.trim()) {
      setNotice({ error: true, text: '先粘贴一段字幕、例题或笔记。' });
      return;
    }
    openAssistant('questions');
  }

  async function addLocalFiles(files) {
    if (notesBusy) return false;
    setFileNotice(null);
    setWritingNotes(true);
    try {
      const { noteParts, attachments } = await readCourseFiles(files);
      if (!noteParts.length && !attachments.length) throw new Error('没有可导入的学习资料。');
      if (noteParts.length && conflict) throw new Error('请先处理笔记冲突，再添加文本资料。');
      const expected = noteParts.length && changed ? draft.base : undefined;
      const saved = await actions.changeLesson(entry, current => {
        const updated = { ...current, attachments: [...(current.attachments || []), ...attachments] };
        if (noteParts.length) {
          updated.notes = appendLessonNotes(changed ? notes : current.notes, noteParts);
        }
        return updated;
      }, expected);
      if (saved) {
        if (noteParts.length) setDraft(null);
        setFileNotice({ text: '学习资料已导入。' });
      } else setFileNotice({ error: true, text: '导入未保存，请核对当前笔记及可用空间后重试。' });
      return saved;
    } catch (error) {
      setFileNotice({ error: true, text: error.message || '无法读取所选文件。' });
      return false;
    } finally {
      setWritingNotes(false);
    }
  }

  return (
    <>
      <a href="#/courses" className="back-link">返回课程目录</a>
      <PageHeading title={lesson.title} guide="lesson" actions={<div className="study-actions"><Button variant="secondary" onClick={() => openAssistant()}><Sparkles size={16} />问问助教</Button><Button variant="secondary" onClick={() => actions.editLesson(course, chapter, lesson)}><Pencil size={16} aria-hidden="true" /> 编辑小节</Button></div>}>
        {course.title} · {chapter.title}
      </PageHeading>
      <div className="lesson-study-layout"><div className="lesson-study-content">
      <section className="panel lesson-video" aria-labelledby="video-heading">
        <IconBox icon={Play} size={22} />
        <div className="row-copy">
          <h2 id="video-heading">学习视频</h2>
          {videoDescription && <span>{videoDescription}</span>}
        </div>
        <div className="video-actions">
          {video && <a className="button button-secondary" href={video} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true" /> {videoLinkLabel}</a>}
          {lesson.completedOn
            ? <span className="pill pill-green"><Check size={15} aria-hidden="true" /> 已学完</span>
            : <Button onClick={() => actions.complete(entry)}><Check size={17} aria-hidden="true" /> 标记学完</Button>}
        </div>
        {lesson.completedOn && lesson.review?.dueOn && <p className="video-followup">下次复习 {formatDate(lesson.review.dueOn)}</p>}
        {player && <LessonVideoPlayer key={player.key} player={player} title={lesson.title} resumeAt={resumeAt}
          onProgress={seconds => actions.saveVideoPosition(entry, player.key, seconds)} />}
      </section>
      <LessonFilesPanel attachments={lesson.attachments} onAdd={addLocalFiles} notice={fileNotice} disabled={notesBusy} />
      <section className="panel content-panel" aria-labelledby="notes-heading">
        <div className="section-head"><IconBox icon={FileText} /><h2 id="notes-heading"><label htmlFor="notes">学习材料</label></h2></div>
        <p className="section-description" id="notes-hint">记录本节视频的字幕、例题或笔记。</p>
        {!draft && !notesBusy && <DraftRecovery records={recoverable.filter(record => record.data.text !== lesson.notes)}
          onRestore={restoreDraft} />}
        <DraftStorageNotice unavailable={unavailable} />
        <textarea id="notes" aria-describedby="notes-hint" placeholder="在这里记录本节要点…" value={notes} maxLength={MATERIAL_LIMIT} readOnly={notesBusy}
          onChange={event => {
            const text = event.target.value;
            setDraft(text === lesson.notes ? null : { text, base: changed ? draft.base : lesson.notes });
            setNotice(null);
          }} />
        {conflict && <div className="info-callout">
          <p role="status">这节课的笔记已更新。当前草稿仍保留，可以核对后合并。</p>
          <details className="recall-notes">
            <summary>查看最新保存的笔记 <ChevronDown size={16} aria-hidden="true" /></summary>
            <div className="note-conflict-preview">{lesson.notes || '最新笔记为空。'}</div>
          </details>
          <div className="study-actions">
            <Button variant="secondary" disabled={notesBusy} onClick={() => setDraft(null)}>采用最新笔记</Button>
            <Button disabled={notesBusy} onClick={() => saveNotes(lesson.notes)}>用当前草稿保存</Button>
          </div>
        </div>}
        <div className="notes-footer">
          <span className="small-muted">{notes.length.toLocaleString('zh-CN')} / {MATERIAL_LIMIT.toLocaleString('zh-CN')} 字</span>
          <div className="study-actions end">
            <Button variant="secondary" disabled={!changed || notesBusy || conflict} onClick={() => saveNotes()}>保存笔记</Button>
            <Button variant="soft" disabled={!notes.trim() || notesBusy || conflict} onClick={openCardImport}>
              {changed ? '保存并拆成闪卡' : '拆成闪卡'}
            </Button>
          </div>
        </div>
        {notes.trim() && <details className="recall-notes">
          <summary>预览笔记 <ChevronDown size={16} aria-hidden="true" /></summary>
          <div className="recall-notes-content"><MarkdownBody value={notes} /></div>
        </details>}
      </section>

      <section className="panel content-panel" aria-labelledby="practice-heading">
        <div className="section-head">
          <IconBox icon={Sparkles} />
          <h2 id="practice-heading">本节练习</h2>
          <Button className="section-action" onClick={prepareQuestions}>
            <Sparkles size={17} aria-hidden="true" /> 让助教出题
          </Button>
        </div>
        {notice && <p className={notice.error ? 'inline-error' : 'inline-success'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
        <LessonPracticeLinks entry={entry} cards={linkedCards} questions={linkedQuestions} workspace={workspace} today={today}
          start={actions.startReviewRound} />
        {lesson.questions.length === 0 && !linkedQuestions.length && <p className="section-description">让助教结合本节笔记出题，预览后加入题库，也会显示在这里。</p>}
        <div className="practice-list">
          {lesson.questions.map((question, index) => <PracticeCard key={question.id} question={question} number={index + 1}
            onRate={result => actions.rateQuestion(entry, question.id, result)} />)}
          {linkedQuestions.map((question, index) => <PracticeCard key={question.id} question={question}
            number={lesson.questions.length + index + 1}
            onRate={result => actions.recordQuestion(question.id, { result: result === 'again' ? 'wrong' : 'correct', response: '', reason: '小节练习自评' })} />)}
        </div>
      </section>
      </div><aside className="lesson-assistant" ref={assistant}>
        <AssistantPanel embedded candidates={[lessonSource(entry, notes)]} subject={course.title} lesson={lessonRef(entry)}
          actions={actions} intent={assistantIntent} />
      </aside></div>
    </>
  );
}

export function ReviewsPage({ reviews, today, feedback }) {
  const due = reviews.filter(({ lesson }) => lesson.review.dueOn <= today);
  const upcoming = reviews.filter(({ lesson }) => lesson.review.dueOn > today);
  return (
    <>
      <PageHeading title="复习计划" guide="reviews" actions={<DateChip date={today} />}>按到期顺序回顾已学小节</PageHeading>
      {feedback && <p className="info-callout" role="status">{feedback}</p>}
      <section className="panel content-panel" aria-labelledby="review-due">
        <div className="section-head"><IconBox icon={CalendarCheck} tone="warm" /><h2 id="review-due">到期复习</h2><span className="count-chip">{due.length} 项</span></div>
        {due.length ? <div className="review-list">{due.map(entry => <ReviewRow key={entry.lesson.id} entry={entry} today={today} showCourse />)}</div>
          : <Empty icon={CalendarCheck} title="到期任务已清空">完成小节学习后，次日就能开始复习。</Empty>}
      </section>
      <section className="panel content-panel" aria-labelledby="review-upcoming">
        <div className="section-head"><IconBox icon={Clock3} /><h2 id="review-upcoming">即将到期</h2></div>
        {upcoming.length ? <div className="review-list">{upcoming.map(entry => <ReviewRow key={entry.lesson.id} entry={entry} today={today} showCourse />)}</div>
          : <Empty icon={History} title="暂时没有后续复习" />}
      </section>
    </>
  );
}

export function ReviewPage({ entry, today, actions, workspace }) {
  const { course, chapter, lesson } = entry;
  const [submitting, setSubmitting] = useState(false);
  const imported = linkedLessonItems(workspace.questions, entry, workspace.courses).map(question => {
    const result = question.attempts.at(-1)?.result;
    return { ...question, libraryId: question.id, result: result === 'wrong' ? 'again' : result === 'correct' ? 'known' : null };
  });
  const allQuestions = [...lesson.questions, ...imported];
  const [questionIds] = useState(() => {
    const flagged = allQuestions.filter(question => question.result === 'again');
    return (flagged.length ? flagged : allQuestions.slice(0, 3)).map(question => question.id);
  });
  const questions = questionIds.map(id => allQuestions.find(question => question.id === id)).filter(Boolean);
  const due = lesson.review?.dueOn;
  const ready = due && due <= today;

  async function submit(result) {
    if (submitting) return;
    setSubmitting(true);
    try {
      await actions.review(entry, result);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <a href="#/reviews" className="back-link">返回复习计划</a>
      <PageHeading title={lesson.title} guide="lessonReview" actions={due && <DueLabel due={due} today={today} />}>{course.title} · {chapter.title}</PageHeading>
      <section className="panel content-panel" aria-labelledby="recall-heading">
        <div className="section-head"><IconBox icon={History} tone="warm" /><h2 id="recall-heading">先回忆，再对照</h2></div>
        <p className="section-description">试着说出本节的定义、结论和解题步骤，再打开材料核对。</p>
        <details className="recall-notes">
          <summary>查看学习材料 <ChevronDown size={16} aria-hidden="true" /></summary>
          <div className="recall-notes-content"><MathText value={lesson.notes.trim() || '这一节还没有笔记。'} /></div>
        </details>
        <CourseAttachments attachments={lesson.attachments} />
        <a className="text-link" href={`#/lesson/${lesson.id}`}>打开小节详情</a>
      </section>
      {questions.length > 0 && (
        <section className="panel content-panel" aria-labelledby="retry-heading">
          <div className="section-head"><IconBox icon={ListChecks} /><h2 id="retry-heading">做题回顾</h2></div>
          <div className="practice-list">{questions.map((question, index) => <PracticeCard key={question.id} question={question} number={index + 1}
            onRate={result => question.libraryId
              ? actions.recordQuestion(question.libraryId, { result: result === 'again' ? 'wrong' : 'correct', response: '', reason: '小节复习自评' })
              : actions.rateQuestion(entry, question.id, result)} />)}</div>
        </section>
      )}
      <section className="panel content-panel finish-panel" aria-labelledby="finish-heading">
        <div className="section-head"><IconBox icon={CircleCheck} tone="green" /><h2 id="finish-heading">提交本节复习结果</h2></div>
        {ready ? <div className="finish-actions">
          <Button variant="secondary" disabled={submitting} onClick={() => submit('again')}>需再练</Button>
          <Button disabled={submitting} onClick={() => submit('known')}><Check size={17} aria-hidden="true" /> 会做</Button>
        </div> : <p className="section-description">{due ? `这项复习将在 ${formatDate(due)} 开始。` : '目前没有为这一节安排复习。'}</p>}
      </section>
    </>
  );
}

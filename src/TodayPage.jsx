import React from 'react';
import { ArrowRight, BookOpen, ChevronRight, FilePenLine, History, Layers3, ListChecks, Play, Sparkles, Target, Upload } from 'lucide-react';
import { IconBox } from './CourseOverview.jsx';
import { lessonHref } from './lessonLinks.js';
import { isTaskDue, isWrong } from './library.js';
import { pendingReviewRounds, reviewRoundHref } from './reviewRounds.js';
import { lastOpenedLesson, listLessons } from './study.js';
import { Button, DateChip, PageHeading } from './ui.jsx';

function ExploreAction({ title, description, icon, href, onClick, primary }) {
  const contents = <>
    <IconBox icon={icon} />
    <span className="explore-action-copy"><strong>{title}</strong><span>{description}</span></span>
    <ArrowRight size={17} aria-hidden="true" />
  </>;
  const className = `explore-action${primary ? ' explore-action-primary' : ''}`;
  return href ? <a className={className} href={href}>{contents}</a>
    : <button className={className} type="button" onClick={onClick}>{contents}</button>;
}

function ExplorePanel({ first, onCreateCourse }) {
  return <section className="panel explore-panel" aria-labelledby="explore-title">
    <div className="explore-panel-heading">
      <h2 id="explore-title">开始探索</h2>
      {first && <p>从一份资料、一篇笔记，或一个想弄懂的问题开始。</p>}
    </div>
    <div className="explore-actions">
      <ExploreAction primary icon={Upload} title="导入资料" description="把文本、PDF 或卡包变成学习记录" href="#/import" />
      <ExploreAction icon={FilePenLine} title="写笔记" description="随手记下想法与重点" href="#/notes?new=1" />
      <ExploreAction icon={BookOpen} title="新建课程" description="用章节整理学习内容" onClick={onCreateCourse} />
      <ExploreAction icon={Sparkles} title="问助教" description="讲解概念、出题或整理笔记" href="#/assistant" />
    </div>
  </section>;
}

function CourseSelection({ courses, selectedId, onSelect }) {
  return <section className="panel today-block today-courses" aria-labelledby="today-courses-title">
    <div className="today-block-heading">
      <h2 id="today-courses-title">选择课程</h2>
      <a className="text-link" href="#/courses">管理课程 <ArrowRight size={16} aria-hidden="true" /></a>
    </div>
    {courses.length === 0 ? <p className="small-muted">还没有课程。新建或导入课程后，就能在这里切换。</p>
      : <div className="today-course-options" role="radiogroup" aria-labelledby="today-courses-title">
        {courses.map((course, index) => {
          const lessons = listLessons(course);
          const completed = lessons.filter(({ lesson }) => lesson.completedOn).length;
          const selected = course.id === selectedId;
          const progressId = `today-course-progress-${index}`;
          return <label className="today-course-option" key={course.id}>
            <IconBox icon={BookOpen} />
            <span className="today-course-copy">
              <strong>{course.title}</strong>
              <span id={progressId}>
                {lessons.length ? `已完成 ${completed} / ${lessons.length} 节` : '还没有小节'}
              </span>
            </span>
            <input type="radio" name="today-course" checked={selected} onChange={() => onSelect(course.id)}
              aria-label={course.title} aria-describedby={progressId} />
          </label>;
        })}
      </div>}
  </section>;
}

export function TodayPage({ workspace, course, reviews, today, onSelectCourse, onCreateCourse }) {
  const resume = lastOpenedLesson(workspace.courses, workspace.lastLesson);
  const next = listLessons(course).find(({ lesson }) => !lesson.completedOn);
  const nextEntry = next && { ...next, course };
  const pending = [...pendingReviewRounds(workspace, 'cards', today), ...pendingReviewRounds(workspace, 'questions', today)];
  const checklist = [
    { href: '#/plan?tasks=due', icon: Target, count: workspace.tasks.filter(task => isTaskDue(task, today)).length,
      label: count => `查看 ${count} 项到期任务` },
    { href: '#/cards?session=due', icon: Layers3, count: workspace.cards.filter(card => card.dueOn <= today).length,
      label: count => `复习 ${count} 张闪卡` },
    { href: '#/questions/wrong?session=practice', icon: ListChecks, count: workspace.questions.filter(isWrong).length,
      label: count => `重练 ${count} 道错题` },
    { href: '#/reviews', icon: History, count: reviews.filter(({ lesson }) => lesson.review.dueOn <= today).length,
      label: count => `复习 ${count} 节课程` },
  ].filter(item => item.count > 0);
  const hasAgenda = checklist.length > 0 || pending.length > 0;
  const resumeHref = resume && lessonHref(resume);
  const nextHref = nextEntry && lessonHref(nextEntry);
  const showNext = nextHref && nextHref !== resumeHref;
  const hasCourseAction = Boolean(resume || showNext);
  const exploreFirst = !hasCourseAction && !hasAgenda;
  const explore = <ExplorePanel first={exploreFirst} onCreateCourse={onCreateCourse} />;

  return <>
    <PageHeading title="今天想探索什么" guide="today" actions={<DateChip date={today} />}>{workspace.settings.name}</PageHeading>
    <div className="today-workbench">
      {exploreFirst && explore}
      {hasCourseAction && <section className="panel today-block" aria-labelledby="today-continue-title">
        <div className="today-block-heading"><h2 id="today-continue-title">继续学习</h2></div>
        {resume && <div className="today-lesson">
          <IconBox icon={History} />
          <div className="row-copy">
            <strong>{resume.lesson.title}</strong>
            <span>{resume.course.title} · {resume.chapter.title}{resume.lesson.completedOn ? ' · 已学完' : ''}</span>
          </div>
          <a className="button button-primary" href={resumeHref}>
            <Play size={16} aria-hidden="true" /> 继续上次学习
          </a>
        </div>}
        {showNext && <div className={`today-lesson${resume ? ' today-lesson-next' : ''}`}>
          <IconBox icon={BookOpen} />
          <div className="row-copy"><span>下一节 · {course.title}</span>
            <strong>{next.lesson.title}</strong>
          </div>
          <a className="button button-secondary" href={nextHref}>开始学习</a>
        </div>}
      </section>}
      {hasAgenda && <section className="panel today-block" aria-labelledby="today-agenda-title">
        <div className="today-block-heading"><h2 id="today-agenda-title">今天待办</h2></div>
        <ul className="today-checklist">
          {pending.map(round => <li key={round.id}>
            <a href={reviewRoundHref(round)}>
              <IconBox icon={Play} size={17} /><span>继续{round.label}</span><ChevronRight size={17} aria-hidden="true" />
            </a>
          </li>)}
          {checklist.map(({ href, icon, count, label }) => <li key={href}>
            <a href={href}><IconBox icon={icon} size={17} /><span>{label(count)}</span><ChevronRight size={17} aria-hidden="true" /></a>
          </li>)}
        </ul>
      </section>}
      {!exploreFirst && explore}
      <CourseSelection courses={workspace.courses} selectedId={course?.id} onSelect={onSelectCourse} />
    </div>
  </>;
}

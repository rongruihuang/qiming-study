import React from 'react';
import { Check, ChevronDown, History } from 'lucide-react';
import { formatDate } from './study.js';

export function IconBox({ icon: Icon, tone = 'purple', size = 20 }) {
  return <span className={`icon-box icon-box-${tone}`}><Icon size={size} aria-hidden="true" /></span>;
}

export function LessonStatus({ completed }) {
  return completed
    ? <span className="pill pill-green"><Check size={13} aria-hidden="true" /> 已学完</span>
    : <span className="pill pill-neutral">未学习</span>;
}

export function DueLabel({ due, today }) {
  if (due < today) return <span className="pill pill-warm">已逾期</span>;
  if (due === today) return <span className="pill pill-purple">今日到期</span>;
  return <span className="pill pill-neutral">{formatDate(due)}</span>;
}

export function ReviewRow({ entry, today, showCourse = false }) {
  const { lesson, chapter, course } = entry;
  const due = lesson.review.dueOn;
  const action = due <= today;
  const again = lesson.questions.filter(question => question.result === 'again').length;
  return (
    <div className="review-row">
      <IconBox icon={History} tone="warm" size={18} />
      <div className="row-copy">
        <strong>{lesson.title}</strong>
        <span>{showCourse ? course.title : chapter.title}{again > 0 && ` · ${again} 题待再练`}</span>
      </div>
      <DueLabel due={due} today={today} />
      {action && <a className="button button-secondary button-compact" href={`#/review/${lesson.id}`}>去复习</a>}
    </div>
  );
}

export function CoursePicker({ courses, courseId, onSelect }) {
  return (
    <label className="course-picker">
      <span className="sr-only">切换课程</span>
      <select value={courseId || ''} disabled={!courses.length} onChange={event => onSelect(event.target.value)}>
        {!courses.length && <option value="">暂无课程</option>}
        {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
      </select>
      <ChevronDown className="select-chevron" size={17} aria-hidden="true" />
    </label>
  );
}

import React from 'react';
import { BookOpen } from 'lucide-react';
import { lessonHref, recordLessons } from './lessonLinks.js';

export function LessonSourceLinks({ item, courses }) {
  const sources = recordLessons(item, courses);
  if (!sources.length) return null;
  return <div className="lesson-source-links">
    <BookOpen size={15} aria-hidden="true" /> <span>来源小节</span>
    {sources.map(entry => {
      const href = lessonHref(entry);
      return <a className="text-link" key={href} href={href}>{entry.course.title} · {entry.lesson.title}</a>;
    })}
  </div>;
}

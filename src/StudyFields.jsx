import React from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MathText } from './ui.jsx';

export function MarkdownBody({ value }) {
  return <div className="markdown-body">
    <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
      img: ({ alt, src }) => <span className="markdown-image-label">{alt || src || '图片'}</span>,
    }}>{value}</Markdown>
  </div>;
}

export function CardText({ value, media }) {
  return <div className="study-text">{value.split(/(\[\[anki-media:\d+\]\])/g).map((part, index) => {
    const match = part.match(/^\[\[anki-media:(\d+)\]\]$/);
    if (!match) return part.trim() && (part.includes('$')
      ? <MathText key={index} value={part} /> : <MarkdownBody key={index} value={part} />);
    const attachment = media?.[Number(match[1])];
    if (!attachment) return null;
    return attachment.kind === 'image'
      ? <img key={index} className="study-image" src={attachment.src} alt={attachment.name} loading="lazy" />
      : <audio key={index} src={attachment.src} controls preload="none" aria-label={attachment.name} />;
  })}</div>;
}

export function SubjectField({ subjects, value, onChange, id = 'subject-options', required = true, disabled = false }) {
  return <label>主题
    <input list={id} value={value} onChange={event => onChange(event.target.value)} placeholder={required ? "例如 高等数学、英语、JavaScript" : "留空时使用材料原有主题"} required={required} maxLength={100} disabled={disabled} />
    <datalist id={id}>{subjects.map(subject => <option key={subject} value={subject} />)}</datalist>
  </label>;
}

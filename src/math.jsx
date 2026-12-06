import React from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

export default function RenderMath({ value }) {
  const pieces = value.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return <div className="math-text">{pieces.map((piece, index) => {
    if (index % 2 === 0) return <React.Fragment key={index}>{piece}</React.Fragment>;
    const displayMode = piece.startsWith('$$');
    const delimiter = displayMode ? 2 : 1;
    const html = katex.renderToString(piece.slice(delimiter, -delimiter), {
      displayMode,
      throwOnError: false,
      trust: false,
    });
    if (displayMode) return <div key={index} className="math-display" dangerouslySetInnerHTML={{ __html: html }} />;
    return <span key={index} dangerouslySetInnerHTML={{ __html: html }} />;
  })}</div>;
}

import React, { useMemo } from 'react';
import { parseRichHtmlToAst, type RichTextNode } from '../utils/richText';

interface RichTextRendererProps {
  html: string;
  isOwn?: boolean;
}

function renderNode(node: RichTextNode, key: string, isOwn: boolean): React.ReactNode {
  if (node.type === 'text') {
    return node.text;
  }
  if (node.type === 'br') {
    return <br key={key} />;
  }

  const children = node.children.map((child, idx) =>
    renderNode(child, `${key}-${idx}`, isOwn)
  );

  switch (node.tag) {
    case 'p':
      return (
        <p key={key} className="leading-relaxed [&:not(:last-child)]:mb-1.5">
          {children}
        </p>
      );
    case 'strong':
      return (
        <strong key={key} className="font-semibold">
          {children}
        </strong>
      );
    case 'em':
      return (
        <em key={key} className="italic">
          {children}
        </em>
      );
    case 'u':
      return (
        <u key={key} className="underline underline-offset-2">
          {children}
        </u>
      );
    case 's':
      return (
        <s key={key} className="line-through opacity-80">
          {children}
        </s>
      );
    case 'code':
      return (
        <code
          key={key}
          className={`rounded px-1.5 py-0.5 font-mono text-[0.84em] ${
            isOwn
              ? 'bg-white/20 text-white'
              : 'bg-slate-200/80 text-slate-900 dark:bg-slate-700/80 dark:text-slate-100'
          }`}
        >
          {children}
        </code>
      );
    case 'mark':
      return (
        <mark
          key={key}
          className={`rounded px-1 py-0.5 ${
            isOwn
              ? 'bg-amber-300/90 text-slate-950'
              : 'bg-amber-200/90 text-slate-950 dark:bg-amber-400/30 dark:text-amber-100'
          }`}
        >
          {children}
        </mark>
      );
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className={`my-1.5 rounded-lg px-3 py-2 text-[0.94em] italic ${
            isOwn
              ? 'bg-white/15 text-blue-50'
              : 'bg-slate-200/60 text-slate-700 dark:bg-slate-700/60 dark:text-slate-200'
          }`}
        >
          {children}
        </blockquote>
      );
    case 'ul':
      return (
        <ul key={key} className="my-1 list-disc space-y-0.5 pl-5">
          {children}
        </ul>
      );
    case 'ol':
      return (
        <ol key={key} className="my-1 list-decimal space-y-0.5 pl-5">
          {children}
        </ol>
      );
    case 'li':
      return (
        <li key={key} className="leading-relaxed">
          {children}
        </li>
      );
    case 'a':
      return (
        <a
          key={key}
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          className={`underline underline-offset-2 transition-opacity hover:opacity-80 ${
            isOwn ? 'text-white font-medium' : 'text-blue-600 dark:text-blue-400'
          }`}
        >
          {children}
        </a>
      );
    case 'span':
      return (
        <span
          key={key}
          style={
            node.color
              ? {
                  color: isOwn && node.color === '#0f172a' ? '#ffffff' : node.color,
                }
              : undefined
          }
        >
          {children}
        </span>
      );
    default:
      return <span key={key}>{children}</span>;
  }
}

export function RichTextRenderer({ html, isOwn = false }: RichTextRendererProps) {
  const ast = useMemo(() => parseRichHtmlToAst(html), [html]);
  if (ast.length === 0) return null;

  return (
    <div className="break-words text-[15px] leading-relaxed">
      {ast.map((node, idx) => renderNode(node, `rt-${idx}`, isOwn))}
    </div>
  );
}

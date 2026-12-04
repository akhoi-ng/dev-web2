import React, { useMemo } from 'react';
import { purifyToFragment } from '../utils/richText';

interface RichTextRendererProps {
  html: string;
  isOwn?: boolean;
}

/**
 * Hiển thị HTML của tin nhắn. HTML đã được server sanitize; ở đây DOMPurify làm sạch lại với cùng
 * allowlist (p, br, strong, em, ul, ol, li, a[href]) rồi DỰNG PHẦN TỬ REACT từ cây DOM, không dùng
 * dangerouslySetInnerHTML. Thẻ ngoài allowlist chỉ còn lại chữ.
 */
function renderNode(node: Node, key: string, isOwn: boolean): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const children = Array.from(el.childNodes).map((child, idx) => renderNode(child, `${key}-${idx}`, isOwn));

  switch (el.tagName.toLowerCase()) {
    case 'p':
      return (
        <p key={key} className="leading-relaxed [&:not(:last-child)]:mb-1.5">
          {children}
        </p>
      );
    case 'br':
      return <br key={key} />;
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
        <li key={key} className="leading-relaxed [&>p]:inline">
          {children}
        </li>
      );
    case 'a': {
      const href = el.getAttribute('href');
      if (!href) return <span key={key}>{children}</span>;
      return (
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className={`underline underline-offset-2 transition-opacity hover:opacity-80 ${
            isOwn ? 'font-medium text-white' : 'text-blue-600 dark:text-blue-400'
          }`}
        >
          {children}
        </a>
      );
    }
    default:
      return <React.Fragment key={key}>{children}</React.Fragment>;
  }
}

export function RichTextRenderer({ html, isOwn = false }: RichTextRendererProps) {
  const nodes = useMemo(() => {
    const frag = purifyToFragment(html);
    return Array.from(frag.childNodes).map((n, idx) => renderNode(n, `rt-${idx}`, isOwn));
  }, [html, isOwn]);
  if (nodes.length === 0) return null;
  return <div className="break-words text-[15px] leading-relaxed">{nodes}</div>;
}

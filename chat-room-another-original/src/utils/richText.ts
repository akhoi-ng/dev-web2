export type RichTextNode =
  | { type: 'text'; text: string }
  | { type: 'br' }
  | {
      type: 'element';
      tag:
        | 'p'
        | 'strong'
        | 'em'
        | 'u'
        | 's'
        | 'code'
        | 'blockquote'
        | 'ul'
        | 'ol'
        | 'li'
        | 'a'
        | 'mark'
        | 'span';
      href?: string;
      color?: string;
      children: RichTextNode[];
    };

const TAG_NORMALIZATION: Record<
  string,
  | 'p'
  | 'strong'
  | 'em'
  | 'u'
  | 's'
  | 'code'
  | 'blockquote'
  | 'ul'
  | 'ol'
  | 'li'
  | 'a'
  | 'mark'
  | 'span'
  | 'br'
> = {
  p: 'p',
  div: 'p',
  h1: 'p',
  h2: 'p',
  h3: 'p',
  b: 'strong',
  strong: 'strong',
  i: 'em',
  em: 'em',
  u: 'u',
  s: 's',
  strike: 's',
  del: 's',
  code: 'code',
  pre: 'code',
  blockquote: 'blockquote',
  ul: 'ul',
  ol: 'ol',
  li: 'li',
  a: 'a',
  mark: 'mark',
  span: 'span',
  br: 'br',
};

const DROP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'noscript',
  'template',
]);

const ALLOWED_TEXT_COLORS = new Set([
  '#dc2626',
  '#ea580c',
  '#ca8a04',
  '#16a34a',
  '#0068ff',
  '#7c3aed',
  '#db2777',
  '#0f172a',
  '#ffffff',
]);

export function sanitizeLinkUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    // Allow shorthand domain links like "example.com" only if explicitly prefixed with https:// by caller
    return undefined;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'");
}

function escapeHtmlText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractSafeColor(attrString: string): string | undefined {
  const styleMatch = attrString.match(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (!styleMatch) return undefined;
  const styleValue = styleMatch[1] ?? styleMatch[2] ?? '';
  const colorMatch = styleValue.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
  if (!colorMatch) return undefined;
  const rawColor = colorMatch[1].trim().toLowerCase();
  if (ALLOWED_TEXT_COLORS.has(rawColor)) {
    return rawColor;
  }
  const rgbMatch = rawColor.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/);
  if (rgbMatch) {
    const hex =
      '#' +
      [rgbMatch[1], rgbMatch[2], rgbMatch[3]]
        .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
        .join('');
    if (ALLOWED_TEXT_COLORS.has(hex)) {
      return hex;
    }
  }
  return undefined;
}

function extractHref(attrString: string): string | undefined {
  const hrefMatch = attrString.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  if (!hrefMatch) return undefined;
  const raw = decodeHtmlEntities(hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '');
  return sanitizeLinkUrl(raw);
}

/**
 * Parses arbitrary WYSIWYG HTML into a strict allowlisted AST.
 * Completely strips executable tags, event handlers, and unsafe URL schemes.
 */
export function parseRichHtmlToAst(rawHtml: string): RichTextNode[] {
  if (!rawHtml || typeof rawHtml !== 'string') return [];

  // Strip HTML comments first
  const cleaned = rawHtml.replace(/<!--[\s\S]*?-->/g, '');
  const root: RichTextNode[] = [];
  const stack: Array<{ tag: string; node: Extract<RichTextNode, { type: 'element' }> | null }> = [];
  let skipDepth = 0;

  const currentChildren = (): RichTextNode[] => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const entry = stack[i];
      if (entry.node) return entry.node.children;
    }
    return root;
  };

  const tokenRegex = /<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    const [fullToken, rawTagName, rawAttrs = '', textChunk] = match;

    if (textChunk !== undefined) {
      if (skipDepth > 0) continue;
      const decoded = decodeHtmlEntities(textChunk);
      if (decoded.length > 0) {
        currentChildren().push({ type: 'text', text: decoded });
      }
      continue;
    }

    const tagName = rawTagName.toLowerCase();
    const isClosing = fullToken.startsWith('</');
    const isSelfClosing = fullToken.endsWith('/>') || tagName === 'br' || tagName === 'hr' || tagName === 'img';

    if (DROP_WITH_CONTENT.has(tagName)) {
      if (!isClosing && !isSelfClosing) {
        skipDepth += 1;
      } else if (isClosing && skipDepth > 0) {
        skipDepth -= 1;
      }
      continue;
    }

    if (skipDepth > 0) continue;

    if (isClosing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tagName) {
          stack.splice(i, stack.length - i);
          break;
        }
      }
      continue;
    }

    const mapped = TAG_NORMALIZATION[tagName];
    if (!mapped) {
      if (!isSelfClosing) {
        stack.push({ tag: tagName, node: null });
      }
      continue;
    }

    if (mapped === 'br') {
      currentChildren().push({ type: 'br' });
      continue;
    }

    const elementNode: Extract<RichTextNode, { type: 'element' }> = {
      type: 'element',
      tag: mapped,
      children: [],
    };

    if (mapped === 'a') {
      const safeHref = extractHref(rawAttrs);
      if (safeHref) {
        elementNode.href = safeHref;
      } else {
        // Downgrade invalid/unsafe link to neutral span so text remains readable without href
        elementNode.tag = 'span';
      }
    }

    if (mapped === 'span') {
      const safeColor = extractSafeColor(rawAttrs);
      if (safeColor) {
        elementNode.color = safeColor;
      }
    }

    currentChildren().push(elementNode);
    if (!isSelfClosing) {
      stack.push({ tag: tagName, node: elementNode });
    }
  }

  return pruneEmptyNodes(root);
}

function pruneEmptyNodes(nodes: RichTextNode[]): RichTextNode[] {
  const out: RichTextNode[] = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      if (node.text.length > 0) out.push(node);
    } else if (node.type === 'br') {
      out.push(node);
    } else {
      const prunedChildren = pruneEmptyNodes(node.children);
      if (prunedChildren.length > 0 || node.tag === 'p') {
        if (prunedChildren.length === 0 && node.tag === 'p') continue;
        out.push({ ...node, children: prunedChildren });
      }
    }
  }
  return out;
}

export function serializeAstToHtml(nodes: RichTextNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return escapeHtmlText(node.text);
      if (node.type === 'br') return '<br />';
      const inner = serializeAstToHtml(node.children);
      if (node.tag === 'a' && node.href) {
        return `<a href="${escapeHtmlText(node.href)}">${inner}</a>`;
      }
      if (node.tag === 'span' && node.color) {
        return `<span style="color:${node.color}">${inner}</span>`;
      }
      return `<${node.tag}>${inner}</${node.tag}>`;
    })
    .join('');
}

export function sanitizeRichHtml(rawHtml: string): string {
  const ast = parseRichHtmlToAst(rawHtml);
  return serializeAstToHtml(ast);
}

export function extractPlainTextFromAst(nodes: RichTextNode[]): string {
  const parts: string[] = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      parts.push(node.text);
    } else if (node.type === 'br') {
      parts.push(' ');
    } else {
      const inner = extractPlainTextFromAst(node.children);
      if (inner) {
        parts.push(inner);
        if (node.tag === 'p' || node.tag === 'li' || node.tag === 'blockquote') {
          parts.push(' ');
        }
      }
    }
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

export function extractPlainText(rawHtml: string): string {
  return extractPlainTextFromAst(parseRichHtmlToAst(rawHtml));
}

export const EDITOR_COLOR_SWATCHES = [
  { label: 'Mặc định', value: '' },
  { label: 'Xanh dương', value: '#0068ff' },
  { label: 'Đỏ', value: '#dc2626' },
  { label: 'Cam', value: '#ea580c' },
  { label: 'Xanh lá', value: '#16a34a' },
  { label: 'Tím', value: '#7c3aed' },
];

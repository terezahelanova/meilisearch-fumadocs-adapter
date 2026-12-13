import type { ElementContent } from 'hast';
import { toHtml } from 'hast-util-to-html';

export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Build a case-insensitive regex matching any whitespace-separated query term. */
export function buildRegexFromQuery(query: string): RegExp | null {
  const terms = [...new Set(query.trim().split(/\s+/).filter(Boolean))];
  const source = terms
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  return source ? new RegExp(source, 'gi') : null;
}

export function highlightText(
  text: string,
  regex: RegExp,
  style?: string,
): ElementContent[] | null {
  regex.lastIndex = 0;
  const children: ElementContent[] = [];
  let position = 0;

  for (const match of text.matchAll(regex)) {
    const start = match.index;
    if (start > position) {
      children.push({ type: 'text', value: text.slice(position, start) });
    }
    children.push({
      type: 'element',
      tagName: 'mark',
      properties: style === undefined ? {} : { style },
      children: [{ type: 'text', value: match[0] }],
    });
    position = start + match[0].length;
  }

  if (children.length === 0) return null;
  if (position < text.length) {
    children.push({ type: 'text', value: text.slice(position) });
  }
  return children;
}

export function highlightPlainText(text: string, query: string): string {
  const regex = buildRegexFromQuery(query);
  const children = (regex && highlightText(text, regex)) || [
    { type: 'text' as const, value: text },
  ];
  return toHtml(children);
}

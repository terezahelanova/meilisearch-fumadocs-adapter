import { buildRegexFromQuery, highlightText } from './highlight';
import { codeToHast } from 'shiki';
import { toHtml } from 'hast-util-to-html';
import type { ShikiTransformer } from 'shiki';
import type { Element, Root, Text } from 'hast';
import { remark } from 'remark';

type ParsedCodeBlock = {
  lang: string;
  code: string;
};

const parser = remark();

const MARK_STYLE = 'background-color: #ffe066; color: #24292e; border-radius: 2px; padding: 0 1px;';

export function parseCodeBlock(content: string): ParsedCodeBlock | null {
  const trimmed = content.trim();
  if (!trimmed) {
    return null;
  }

  const { children } = parser.parse(trimmed);
  const code = children[0];
  if (children.length !== 1 || code?.type !== 'code') {
    return null;
  }

  return {
    lang: code.lang || 'text',
    code: code.value,
  };
}

function highlightHastNode(node: Element | Root, regex: RegExp): void {
  if (node.type === 'element' && node.tagName === 'span') {
    const text = node.children
      .filter((child): child is Text => child.type === 'text')
      .map((child) => child.value)
      .join('');

    const children = text ? highlightText(text, regex, MARK_STYLE) : null;
    if (children) {
      node.children = children;
      return;
    }
  }

  for (const child of node.children) {
    if (child.type === 'element') highlightHastNode(child, regex);
  }
}

export async function renderCodeBlockHast(
  codeBlock: ParsedCodeBlock,
  query: string,
): Promise<Root> {
  const regex = buildRegexFromQuery(query);
  const highlightTransformer: ShikiTransformer = {
    name: 'search-highlight',
    code(node) {
      if (regex) highlightHastNode(node, regex);
    },
  };
  const heightTransformer: ShikiTransformer = {
    name: 'search-code-height',
    pre(node) {
      node.properties.style = `max-height: none; height: auto; ${node.properties.style || ''}`;
    },
  };

  const options = {
    theme: 'one-dark-pro',
    transformers: [highlightTransformer, heightTransformer],
  };

  try {
    return await codeToHast(codeBlock.code, { ...options, lang: codeBlock.lang });
  } catch {
    return codeToHast(codeBlock.code, { ...options, lang: 'text' });
  }
}

export async function highlightCodeBlock(
  codeBlock: ParsedCodeBlock,
  query: string,
): Promise<string> {
  return toHtml(await renderCodeBlockHast(codeBlock, query));
}

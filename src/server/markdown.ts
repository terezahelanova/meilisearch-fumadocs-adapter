import { remark } from 'remark';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import { toHtml } from 'hast-util-to-html';
import type { Element, ElementContent, Root as HastRoot, RootContent } from 'hast';
import type { MdxJsxFlowElement, MdxJsxTextElement } from 'mdast-util-mdx';
import type { Options as RemarkRehypeOptions } from 'remark-rehype';
import { buildRegexFromQuery, highlightText } from './highlight';
import { renderCodeBlockHast } from './code';

const MDX_TEXT_ATTRIBUTES = ['title', 'description', 'label'];

type RehypeState = Parameters<NonNullable<RemarkRehypeOptions['unknownHandler']>>[0];

function mdxJsxHandler(
  state: RehypeState,
  node: MdxJsxFlowElement | MdxJsxTextElement,
): ElementContent[] {
  const name = node.name ?? '';
  const children = state.all(node);

  if (name === 'img') {
    const alt = node.attributes.find(
      (attr) => attr.type === 'mdxJsxAttribute' && attr.name === 'alt',
    );
    return alt?.type === 'mdxJsxAttribute' && typeof alt.value === 'string'
      ? [{ type: 'text', value: alt.value }]
      : [];
  }

  if (/^[a-z]/.test(name)) {
    const properties: Record<string, string> = {};
    for (const attr of node.attributes) {
      if (attr.type === 'mdxJsxAttribute' && typeof attr.value === 'string') {
        properties[attr.name] = attr.value;
      }
    }
    const element: Element = { type: 'element', tagName: name, properties, children };
    state.patch(node, element);
    return [element];
  }

  const salvaged = MDX_TEXT_ATTRIBUTES.flatMap((attributeName) => {
    const attr = node.attributes.find(
      (attr) => attr.type === 'mdxJsxAttribute' && attr.name === attributeName,
    );
    return attr?.type === 'mdxJsxAttribute' && typeof attr.value === 'string' && attr.value
      ? [strongParagraph(attr.value)]
      : [];
  });

  return [...salvaged, ...children];
}

function strongParagraph(text: string): Element {
  return {
    type: 'element',
    tagName: 'p',
    properties: {},
    children: [
      {
        type: 'element',
        tagName: 'strong',
        properties: {},
        children: [{ type: 'text', value: text }],
      },
    ],
  };
}

function createProcessor(strict: boolean) {
  return (strict ? remark().use(remarkMdx) : remark())
    .use(remarkGfm)
    .use(remarkRehype, {
      allowDangerousHtml: true,
      unknownHandler: () => [],
      handlers: {
        mdxJsxFlowElement: mdxJsxHandler,
        mdxJsxTextElement: mdxJsxHandler,
        image: (_state, node) => ({ type: 'text', value: node.alt ?? '' }),
        imageReference: (_state, node) => ({ type: 'text', value: node.alt ?? '' }),
      },
    })
    .use(rehypeRaw)
    .use(rehypeSanitize);
}

const mdxProcessor = createProcessor(true);
const markdownProcessor = createProcessor(false);

async function toHighlightedHast(rawContent: string, query: string): Promise<HastRoot> {
  let tree;
  let processor = mdxProcessor;

  try {
    tree = processor.parse(rawContent);
  } catch {
    processor = markdownProcessor;
    tree = processor.parse(rawContent);
  }

  const hast = await processor.run(tree);

  pruneEmptyParagraphs(hast);

  const regex = buildRegexFromQuery(query);
  await highlightHast(hast, query, regex);

  return hast;
}

export async function renderContent(rawContent: string, query: string): Promise<string> {
  return toHtml(await toHighlightedHast(rawContent, query)).trim();
}

export async function renderHeading(heading: string, query: string): Promise<string> {
  if (!heading) return '';
  const hast = await toHighlightedHast(heading, query);
  const paragraph = hast.children.find(
    (child): child is Element => child.type === 'element' && child.tagName === 'p',
  );
  return toHtml({ type: 'root', children: paragraph ? paragraph.children : hast.children }).trim();
}

function pruneEmptyParagraphs(parent: { children: RootContent[] }): void {
  parent.children = parent.children.filter((child) => {
    if (child.type !== 'element') return true;
    if (
      child.tagName === 'p' &&
      !child.children.some(
        (inner) =>
          (inner.type === 'text' && inner.value.trim().length > 0) ||
          (inner.type !== 'text' && inner.type !== 'comment'),
      )
    ) {
      return false;
    }
    pruneEmptyParagraphs(child);
    return true;
  });
}

async function highlightHast(
  parent: { children: RootContent[] },
  query: string,
  regex: RegExp | null,
): Promise<void> {
  const children: RootContent[] = [];
  for (const child of parent.children) {
    if (child.type === 'text' && regex) {
      children.push(...(highlightText(child.value, regex) ?? [child]));
      continue;
    }
    if (child.type === 'element') {
      const code =
        child.tagName === 'pre' && child.children.length === 1 ? child.children[0] : undefined;
      if (
        code?.type === 'element' &&
        code.tagName === 'code' &&
        code.children.every((node) => node.type === 'text')
      ) {
        const classes = code.properties.className;
        const classNames = Array.isArray(classes) ? classes : [];
        const language = classNames.find(
          (name) => typeof name === 'string' && name.startsWith('language-'),
        );
        const lang = typeof language === 'string' ? language.slice('language-'.length) : 'text';
        const source = code.children
          .map((node) => node.value)
          .join('')
          .replace(/\n$/, '');
        children.push(...(await renderCodeBlockHast({ lang, code: source }, query)).children);
        continue;
      }
      await highlightHast(child, query, regex);
    }
    children.push(child);
  }
  parent.children = children;
}

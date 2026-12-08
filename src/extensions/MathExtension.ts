import { Node, mergeAttributes } from '@tiptap/core';

function encodeMarkup(markup: string): string {
  try {
    const bytes = new TextEncoder().encode(markup);
    let binary = '';
    bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
    return btoa(binary);
  } catch {
    return btoa(unescape(encodeURIComponent(markup)));
  }
}

function decodeMarkup(encoded: string): string {
  try {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return decodeURIComponent(escape(atob(encoded)));
  }
}

/**
 * Keep rendered KaTeX HTML opaque to ProseMirror. Its nested spans and SVG
 * glyphs are generated layout, not editable document content.
 */
export const KaTeXMarkup = Node.create({
  name: 'katexMarkup',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      markup: {
        default: '',
        parseHTML: (el) => {
          const element = el as HTMLElement;
          const encoded = element.getAttribute('data-katex-html-b64');
          return encoded ? decodeMarkup(encoded) : element.outerHTML;
        },
        renderHTML: (attrs) => ({
          'data-katex-html-b64': encodeMarkup(attrs.markup || ''),
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'span[data-katex-html-b64]' },
      { tag: 'span.katex-display' },
      { tag: 'span.katex' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span');
      dom.setAttribute('data-katex-markup', 'true');
      dom.innerHTML = node.attrs.markup || '';
      return { dom };
    };
  },
});

/**
 * Inline math node — renders inside paragraphs/headings.
 * Stored as: <span data-type="math-inline" data-content="x^2">
 */
export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      content: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-type="math-inline"]',
        getAttrs: (el) => ({
          content: (el as HTMLElement).getAttribute('data-content') ?? '',
        }),
      },
      // Legacy: plain <span class="math-inline">$...$</span>
      {
        tag: 'span.math-inline',
        getAttrs: (el) => ({
          content: (el as HTMLElement).textContent?.replace(/^\$|\$$/g, '') ?? '',
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes({ 'data-type': 'math-inline', 'data-content': HTMLAttributes.content }),
      0,
    ];
  },
});

/**
 * Block math node — renders as its own paragraph-level block.
 * Stored as: <div data-type="math-display" data-content="\sum_i i">
 */
export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      content: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="math-display"]',
        getAttrs: (el) => ({
          content: (el as HTMLElement).getAttribute('data-content') ?? '',
        }),
      },
      // Legacy: <p class="math-display">$$...$$</p> or <div class="math-display">$$...$$</div>
      {
        tag: 'p.math-display',
        getAttrs: (el) => ({
          content: (el as HTMLElement).textContent?.replace(/^\$\$|\$\$$/g, '').trim() ?? '',
        }),
      },
      {
        tag: 'div.math-display',
        getAttrs: (el) => ({
          content: (el as HTMLElement).textContent?.replace(/^\$\$|\$\$$/g, '').trim() ?? '',
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes({ 'data-type': 'math-display', 'data-content': HTMLAttributes.content }),
    ];
  },
});

// Re-export a single object for convenience
export const MathExtension = [KaTeXMarkup, MathInline, MathBlock];

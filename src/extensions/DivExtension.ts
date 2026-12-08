import { Node, mergeAttributes } from '@tiptap/core';

/**
 * Custom TipTap Div extension.
 *
 * TipTap's StarterKit has no concept of a <div> node, so any <div> in
 * pasted or inserted HTML gets silently unwrapped and its class/style
 * attributes are lost — which destroys callout boxes.
 *
 * This extension teaches TipTap to:
 *  1. Parse <div> elements and preserve their class and style attributes.
 *  2. Render them back as <div> elements with those same attributes.
 *  3. Allow nesting (group: 'block', content: 'block+') so that a
 *     callout-box div can contain callout-title and callout-body divs.
 */
export const DivExtension = Node.create({
  name: 'div',

  group: 'block',

  // Allow any block content inside (paragraphs, headings, other divs, etc.)
  content: 'block+',

  // Divs can be nested inside other divs
  defining: true,

  addAttributes() {
    return {
      class: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).getAttribute('class') || null,
        renderHTML: (attrs) => (attrs.class ? { class: attrs.class } : {}),
      },
      style: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).getAttribute('style') || null,
        renderHTML: (attrs) => (attrs.style ? { style: attrs.style } : {}),
      },
      id: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).getAttribute('id') || null,
        renderHTML: (attrs) => (attrs.id ? { id: attrs.id } : {}),
      },
    };
  },

  parseHTML() {
    return [{
      tag: 'div',
      getAttrs: (el) => {
        const element = el as HTMLElement;
        const isSpecializedNode =
          element.hasAttribute('data-svg-wrapper') ||
          element.hasAttribute('data-svg-b64') ||
          element.hasAttribute('data-style-block') ||
          element.hasAttribute('data-annotated-image') ||
          element.getAttribute('data-type') === 'math-display' ||
          element.classList.contains('math-display');

        return isSpecializedNode ? false : null;
      },
    }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes), 0];
  },
});

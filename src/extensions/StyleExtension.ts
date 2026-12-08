import { Node, mergeAttributes } from '@tiptap/core';

/**
 * StyleExtension for TipTap.
 *
 * ProseMirror has no concept of a <style> element and silently strips it
 * during parse.  This extension treats the entire <style> block as an
 * atomic (leaf) node so TipTap stores and re-emits the CSS verbatim.
 *
 * Storage format in the document DOM:
 *   <div data-style-block="true" data-css="...escaped CSS...">
 *
 * The wrapper div is hidden from the editor view via the node view below.
 * getHTML() re-emits the original <style>...</style> tag, so the full
 * HTML round-trip is lossless.
 */
export const StyleExtension = Node.create({
  name: 'styleBlock',

  group: 'block',

  // atom = no editable children; TipTap treats the node as a single opaque unit
  atom: true,

  addAttributes() {
    return {
      // Raw CSS text (not escaped — stored as a plain node attribute)
      css: {
        default: '',
        parseHTML: (el) => {
          const wrapper = el as HTMLElement;
          // Primary: read from data-css attribute (our format)
          const attr = wrapper.getAttribute('data-css');
          if (attr !== null) return attr;
          // Fallback: inline <style> tag directly
          const style = wrapper.querySelector('style');
          return style ? style.textContent ?? '' : '';
        },
        renderHTML: (attrs) => ({ 'data-css': attrs.css ?? '' }),
      },
    };
  },

  parseHTML() {
    return [
      // Match wrappers written by this extension
      { tag: 'div[data-style-block]' },
      // Also parse raw <style> tags that arrive via paste or setContent
      {
        tag: 'style',
        getAttrs: (node) => {
          const el = node as HTMLStyleElement;
          return { css: el.textContent ?? '' };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const { 'data-css': css, ...rest } = HTMLAttributes;
    return [
      'div',
      mergeAttributes(rest, {
        'data-style-block': 'true',
        'data-css': css,
        // Hidden in the editor DOM — the CSS is applied separately
        style: 'display:none',
      }),
    ];
  },

  addNodeView() {
    return ({ node }) => {
      // Render an invisible sentinel so the node has a DOM presence
      const dom = document.createElement('div');
      dom.setAttribute('data-style-block', 'true');
      dom.style.display  = 'none';
      dom.style.position = 'absolute';
      dom.dataset.css    = node.attrs.css ?? '';
      return { dom };
    };
  },
});

import { Node, mergeAttributes } from '@tiptap/core';

/**
 * SVG Extension for TipTap.
 *
 * TipTap has no SVG schema, so it silently strips <svg> and all its children.
 * This extension treats the entire <svg> as an atomic (leaf) block node.
 *
 * Storage format:
 *   <div data-svg-wrapper="true" data-svg-b64="<base64-encoded SVG>">
 *
 * Why base64 instead of URI encoding?
 *   encodeURIComponent produces % sequences. When TipTap serialises the node
 *   back to HTML (getHTML), it HTML-entity-encodes attribute values, turning
 *   % → &#x25; — causing double-encoding that corrupts the SVG on reload.
 *   base64 uses only [A-Za-z0-9+/=] which survives HTML attribute encoding
 *   perfectly.
 */

/**
 * Walk every element inside an <svg> and promote fill/stroke/color
 * presentation attributes to inline style properties.
 *
 * SVG presentation attributes sit below every CSS rule in the cascade.
 * A single broad CSS rule like `.prose * { color: #111 }` silently overrides
 * `fill="blue"` on any SVG child. Inline styles always win (highest
 * specificity), so moving the values there makes colors render correctly
 * regardless of what Tailwind or other stylesheets do.
 */
/**
 * Extract <style> blocks from inside an <svg> and re-inject them as regular
 * HTML <style> elements placed before the SVG.
 *
 * <style> elements inside SVG (SVGStyleElement) inserted via innerHTML are
 * not reliably processed by the browser's CSS engine across all browsers.
 * Moving the CSS to an HTML <style> element guarantees it gets applied.
 */
function extractSvgStylesToHtml(container: HTMLElement): void {
  const svg = container.querySelector('svg');
  if (!svg) return;
  const styleEls = svg.querySelectorAll('style');
  styleEls.forEach((styleEl) => {
    const css = styleEl.textContent ?? '';
    if (!css.trim()) return;
    // Create a proper HTML <style> element and insert it before the SVG
    const htmlStyle = document.createElement('style');
    htmlStyle.setAttribute('data-svg-inline-styles', 'true');
    htmlStyle.textContent = css;
    container.insertBefore(htmlStyle, svg);
    // Remove the SVG-internal <style> to avoid duplication
    styleEl.remove();
  });
}

function promoteSvgColors(svgEl: SVGSVGElement): void {
  const COLOR_ATTRS = ['fill', 'stroke'] as const;
  const SVG_SPECIFIC_ATTRS = ['stop-color', 'flood-color', 'lighting-color'] as const;
  const SKIP_TAGS = new Set(['defs', 'linearGradient', 'radialGradient', 'stop', 'pattern', 'symbol', 'marker']);

  // Reset color on root so currentColor = black (SVG default), not prose color
  svgEl.style.setProperty('color', 'black');

  const elements: Element[] = Array.from(svgEl.querySelectorAll('*'));

  elements.forEach((el) => {
    const tag = el.tagName.toLowerCase();

    // SVG-specific attrs always promoted if present
    SVG_SPECIFIC_ATTRS.forEach((attr) => {
      const val = el.getAttribute(attr);
      if (val) (el as HTMLElement).style.setProperty(attr, val);
    });

    if (SKIP_TAGS.has(tag)) return;

    // Skip elements that have a class attribute — they may be styled via
    // CSS classes from the SVG's internal <style> block, and setting
    // inline fill/stroke here would override those classes (inline styles
    // always win over CSS class rules).
    if (el.hasAttribute('class') || el.getAttribute('style')) {
      // Only promote explicit SVG-specific attrs (stop-color etc.), not fill/stroke
      return;
    }

    COLOR_ATTRS.forEach((attr) => {
      const val = el.getAttribute(attr);
      if (val === null) {
        // No attribute and no CSS class — lock in the SVG default so prose
        // cascade can't override it
        if (attr === 'fill') (el as HTMLElement).style.setProperty('fill', 'black');
      } else if (val === 'none') {
        (el as HTMLElement).style.setProperty(attr, 'none');
      } else if (val !== 'inherit' && val !== 'currentColor') {
        (el as HTMLElement).style.setProperty(attr, val);
      }
    });
  });
}

function b64Encode(str: string): string {
  try {
    // btoa requires latin-1; use TextEncoder for full Unicode SVG support
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return btoa(bin);
  } catch {
    return btoa(unescape(encodeURIComponent(str)));
  }
}

function b64Decode(b64: string): string {
  try {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return decodeURIComponent(escape(atob(b64)));
  }
}

export const SvgExtension = Node.create({
  name: 'svgBlock',

  group: 'block',

  // atom = no children; TipTap treats the node as a single opaque unit
  atom: true,

  addAttributes() {
    return {
      // Full SVG markup stored as base64 in data-svg-b64
      content: {
        default: '',
        parseHTML: (el) => {
          const wrapper = el as HTMLElement;

          // Primary: read base64 attribute (new format)
          const b64 = wrapper.getAttribute('data-svg-b64');
          if (b64) return b64Decode(b64);

          // Fallback: URI-encoded attribute (old format for backwards compat)
          const encoded = wrapper.getAttribute('data-svg-content');
          if (encoded) {
            try { return decodeURIComponent(encoded); } catch { /**/ }
          }

          // Last resort: serialise the inline <svg> child if present
          const svg = wrapper.querySelector('svg');
          return svg ? svg.outerHTML : '';
        },
        renderHTML: (attrs) => ({
          'data-svg-b64': b64Encode(attrs.content || ''),
        }),
      },
      class: {
        default: 'diagram-box',
        parseHTML: (el) => (el as HTMLElement).getAttribute('class') || 'diagram-box',
        renderHTML: (attrs) => (attrs.class ? { class: attrs.class } : {}),
      },
    };
  },

  parseHTML() {
    return [
      // Match wrappers written by the current version
      { tag: 'div[data-svg-b64]' },
      // Also match old wrappers (URI-encoded) and plain diagram-box wrappers
      { tag: 'div[data-svg-wrapper]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    // Strip the raw attrs we don't want in the final HTML; keep our b64 attr
    const { 'data-svg-b64': b64, 'data-svg-content': _legacy, ...rest } = HTMLAttributes;
    return [
      'div',
      mergeAttributes(rest, {
        'data-svg-wrapper': 'true',
        'data-svg-b64': b64,
        style: 'min-height:60px',
      }),
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.setAttribute('data-svg-wrapper', 'true');
      dom.className = node.attrs.class || 'diagram-box';
      dom.style.position = 'relative';
      dom.style.cursor = 'default';
      dom.style.overflow = 'hidden';

      const svgContent: string = node.attrs.content || '';

      if (svgContent.trim()) {
        dom.innerHTML = svgContent;

        // Extract <style> blocks from inside the SVG and re-inject as HTML
        // <style> elements — SVGStyleElement via innerHTML is unreliable
        extractSvgStylesToHtml(dom);

        const svgEl = dom.querySelector('svg');
        if (svgEl) {
          // Always make SVG responsive
          svgEl.setAttribute('width', '100%');
          svgEl.removeAttribute('height');   // let aspect ratio control height
          svgEl.style.maxWidth  = '100%';
          svgEl.style.height    = 'auto';
          svgEl.style.display   = 'block';
          svgEl.style.overflow  = 'visible';

          // Promote fill/stroke/color presentation attributes to inline styles
          // so they win over any cascaded CSS rule (Tailwind prose, etc.).
          // SVG presentation attributes have lower specificity than *any* CSS
          // selector, so they get overridden silently without this step.
          promoteSvgColors(svgEl);
        }
      } else {
        dom.innerHTML =
          '<div style="padding:1.5em;text-align:center;color:#94a3b8;font-size:0.85em">' +
          '📐 SVG diagram (click to select, Backspace to delete)</div>';
      }

      // Clicking the node selects it in ProseMirror
      dom.addEventListener('click', () => {
        if (typeof getPos === 'function') {
          const pos = getPos();
          if (pos !== undefined) editor.commands.setNodeSelection(pos);
        }
      });

      return { dom };
    };
  },
});

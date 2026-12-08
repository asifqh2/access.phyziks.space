'use client';

// src/components/AdvancedHTMLEditor.tsx
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import TextAlign from '@tiptap/extension-text-align';
import Underline from '@tiptap/extension-underline';
import { Link } from '@tiptap/extension-link';
import { Image } from '@tiptap/extension-image';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { Color } from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Fragment } from 'prosemirror-model';

import { MathExtension } from '@/extensions/MathExtension';
import { DivExtension } from '@/extensions/DivExtension';
import { SvgExtension } from '@/extensions/SvgExtension';
import { StyleExtension } from '@/extensions/StyleExtension';
import { AnnotatedImageExtension } from '@/extensions/AnnotatedImageExtension';
import 'highlight.js/styles/github.css';

import { 
  Bold, Italic, Underline as UnderlineIcon, Strikethrough, Code, 
  Heading1, Heading2, Heading3, List, ListOrdered, Quote,
  Undo, Redo, Link2, Image as ImageIcon, Table as TableIcon,
  AlignLeft, AlignCenter, AlignRight, FileCode, Eye, Sigma,
  GitBranch, ChevronDown, Highlighter, Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon, Minus, Type, Palette, Sparkles, Image as SvgIcon,
  ScanSearch,
} from 'lucide-react';
import { useState, useRef, useEffect } from 'react';
import { common, createLowlight } from 'lowlight';
import 'katex/dist/katex.min.css';

const lowlight = createLowlight(common);

interface AdvancedHTMLEditorProps {
  value: string;
  onChange: (value: string) => void;
}

// Normalize legacy <div class="math-display"> to <p> so ProseMirror doesn't
// complain about block elements in inline content positions.
function normalizeContent(html: string): string {
  return html.replace(/<div([^>]*class="math-display"[^>]*)>([\s\S]*?)<\/div>/g, '<p$1>$2</p>');
}

// ── Extended TextStyle — preserves extra inline style properties ─────────────
// The stock @tiptap/extension-text-style only knows about `color` and
// `fontSize`. Any other CSS property on a <span style="..."> gets silently
// stripped. We extend it here to also preserve background-color, border,
// padding, border-radius, and font-family so badge/kbd spans survive the
// TipTap parse → serialize round-trip intact.
const ExtendedTextStyle = TextStyle.extend({
  addAttributes() {
    return {
      // Keep all existing TextStyle attributes (color, fontSize, etc.)
      ...this.parent?.(),

      // Extra properties used by badge / kbd spans
      backgroundColor: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).style.backgroundColor || null,
        renderHTML: (attrs) => attrs.backgroundColor
          ? { style: `background-color:${attrs.backgroundColor}` }
          : {},
      },
      border: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).style.border || null,
        renderHTML: (attrs) => attrs.border
          ? { style: `border:${attrs.border}` }
          : {},
      },
      padding: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).style.padding || null,
        renderHTML: (attrs) => attrs.padding
          ? { style: `padding:${attrs.padding}` }
          : {},
      },
      borderRadius: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).style.borderRadius || null,
        renderHTML: (attrs) => attrs.borderRadius
          ? { style: `border-radius:${attrs.borderRadius}` }
          : {},
      },
      fontFamily: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).style.fontFamily || null,
        renderHTML: (attrs) => attrs.fontFamily
          ? { style: `font-family:${attrs.fontFamily}` }
          : {},
      },
    };
  },
});

/**
 * Auto-enhance pasted HTML with semantic CSS classes so diagrams, figures,
 * and equation boxes render with the correct visual styles without the author
 * having to manually add classes.
 *
 * Rules applied (in order, idempotent — safe to call multiple times):
 *  1. Map well-known external class names to our permanent equivalents.
 *  2. <div style="overflow-x:auto|scroll"> wrapping math/KaTeX content
 *     → gets class "equation-box" added.
 *  3. <div style="...border..." | "...background..."> with no class
 *     → gets "figure-box".
 *  4. A bare <svg> not already inside a container → wrapped in diagram-box.
 *  5. <img> sole content of a <p> → replaced with <figure><img/></figure>.
 */
function autoEnhanceHtml(html: string): string {
  if (typeof document === 'undefined') return html;

  // ── Protect <style> blocks inside <svg> elements ─────────────────────────
  // SVGs often carry their own <style> in <defs> for CSS-class-based styling.
  // These belong to the SVG, not to the page — we must not extract them.
  // We temporarily replace them with placeholder comments, then restore them
  // after the page-level <style> extraction is done.
  const svgStyles: string[] = [];
  const protectedHtml = html.replace(
    /<svg[\s\S]*?<\/svg>/gi,
    (svg) => svg.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_m, css: string) => {
      const i = svgStyles.length;
      svgStyles.push(css);
      return `<!--SVGSTYLE${i}-->`;
    }),
  );

  // ── Extract page-level <style> blocks before the innerHTML round-trip ──────
  // Browsers silently discard <style> tags when set via innerHTML on a <div>.
  // We pull them out first, then re-inject as data- wrapper divs that the
  // StyleExtension can parse, so the CSS survives TipTap's setContent call.
  const styleBlocks: string[] = [];
  let htmlWithoutStyles = protectedHtml.replace(
    /<style[^>]*>([\s\S]*?)<\/style>/gi,
    (_match, css: string) => {
      styleBlocks.push(css);
      return `<div data-style-block="true" data-css="${css.replace(/"/g, '&quot;')}" style="display:none"></div>`;
    },
  );

  // ── Restore SVG-internal <style> blocks ───────────────────────────────────
  if (svgStyles.length > 0) {
    htmlWithoutStyles = htmlWithoutStyles.replace(
      /<!--SVGSTYLE(\d+)-->/g,
      (_m, i: string) => `<style>${svgStyles[Number(i)]}</style>`,
    );
  }

  const root = document.createElement('div');
  root.innerHTML = htmlWithoutStyles;

  // ── 1. Map external/custom class names → our permanent classes ────────────
  // This handles HTML pasted from external tools that carry their own <style>
  // blocks defining classes like .diagram-container, .formula-block, etc.
  const CLASS_MAP: Record<string, string> = {
    // Diagram / figure containers
    'diagram-container': 'diagram-box',
    'figure-container':  'diagram-box',
    'image-container':   'diagram-box',
    'svg-container':     'diagram-box',
    // Captions
    'diagram-caption':   'diagram-caption-text',
    'figure-caption':    'diagram-caption-text',
    'img-caption':       'diagram-caption-text',
    // Formula / equation boxes
    'formula-block':     'equation-box',
    'formula-box':       'equation-box',
    'math-box':          'equation-box',
    'equation-container':'equation-box',
    'math-block-box':    'equation-box',
    // Concept / info boxes → callout-info
    'concept-box':       'callout-box callout-info',
    'info-box':          'callout-box callout-info',
    'note-box':          'callout-box callout-note',
    // Derivation / step boxes → styled derivation box
    'derivation-step':   'derivation-box',
    'derivation-box':    'derivation-box',
    'step-box':          'derivation-box',
    'solution-box':      'derivation-box',
    'worked-example':    'derivation-box',
  };

  root.querySelectorAll<HTMLElement>('[class]').forEach((el) => {
    // Use getAttribute('class') instead of el.className — SVG elements expose
    // className as an SVGAnimatedString object (not a plain string), so calling
    // .split() on it throws. getAttribute always returns a plain string or null.
    const rawClass = el.getAttribute('class') || '';
    const existing = rawClass.split(/\s+/).filter(Boolean);
    const toAdd: string[] = [];
    existing.forEach((cls) => {
      if (CLASS_MAP[cls]) {
        CLASS_MAP[cls].split(' ').forEach((c) => {
          if (!existing.includes(c) && !toAdd.includes(c)) toAdd.push(c);
        });
      }
    });
    if (toAdd.length) el.setAttribute('class', [...existing, ...toAdd].join(' '));
  });

  // ── 2. Scrollable divs containing math → equation-box ────────────────────
  root.querySelectorAll<HTMLElement>('div').forEach((div) => {
    const style = (div.getAttribute('style') || '').toLowerCase();
    const cls   = div.className || '';
    if (cls.includes('equation-box') || cls.includes('formula-box') || cls.includes('math-box')) return;
    if (!style.includes('overflow-x') && !style.includes('overflow:') && !style.includes('overflow: ')) return;
    const inner = div.innerHTML;
    if (
      inner.includes('\\(') || inner.includes('\\[') ||
      inner.includes('$$')  || inner.includes('katex') ||
      inner.includes('data-type="math') ||
      div.querySelector('math, .katex, .MathJax')
    ) {
      div.className = (cls ? cls + ' ' : '') + 'equation-box';
      const cleaned = div.getAttribute('style')!
        .replace(/overflow[^;]*(;|$)/gi, '').trim().replace(/;$/, '');
      if (cleaned) div.setAttribute('style', cleaned);
      else div.removeAttribute('style');
    }
  });

  // ── 3. Decorative box divs (border/background style, no class) → figure-box
  root.querySelectorAll<HTMLElement>('div').forEach((div) => {
    const style = (div.getAttribute('style') || '').toLowerCase();
    const cls   = div.className || '';
    if (cls) return;
    const looksLikeBox =
      (style.includes('border') || style.includes('background')) &&
      (style.includes('padding') || style.includes('border-radius'));
    if (looksLikeBox) div.className = 'figure-box';
  });

  // ── 4. Bare <svg> not already inside a container → svgBlock wrapper ──────
  root.querySelectorAll<SVGElement>('svg').forEach((svg) => {
    const parent = svg.parentElement;
    if (!parent) return;
    // KaTeX owns SVG glyphs nested inside its generated HTML; its dedicated
    // atom extension preserves that complete markup as one inline node.
    if (svg.closest('.katex, .katex-display')) return;
    // Use getAttribute('class') — parent could be an SVG element whose .className
    // is an SVGAnimatedString, not a plain string.
    const parentCls = parent.getAttribute('class') || '';
    // Skip only if a wrapper already uses the SVG extension's storage format.
    // A visual container class alone does not preserve the SVG through TipTap.
    if (parent.hasAttribute('data-svg-wrapper') || parent.hasAttribute('data-svg-b64')) return;

    // Ensure the SVG has responsive attributes
    if (!svg.getAttribute('width'))  svg.setAttribute('width',  '100%');
    svg.style.maxWidth = '100%';
    svg.style.height   = 'auto';
    svg.style.display  = 'block';

    const svgHTML = svg.outerHTML;

    // Replace the raw <svg> with our wrapper div that SvgExtension can parse
    const wrapper = document.createElement('div');
    wrapper.setAttribute('data-svg-wrapper', 'true');
    // Use base64 — URI-encoding gets double-encoded by TipTap's HTML serialiser
    try {
      const bytes = new TextEncoder().encode(svgHTML);
      let bin = '';
      bytes.forEach((b) => (bin += String.fromCharCode(b)));
      wrapper.setAttribute('data-svg-b64', btoa(bin));
    } catch {
      wrapper.setAttribute('data-svg-b64', btoa(unescape(encodeURIComponent(svgHTML))));
    }
    const hasDiagramContainer =
      parentCls.includes('diagram-box') ||
      parentCls.includes('figure-box') ||
      parentCls.includes('diagram-container');
    wrapper.className = hasDiagramContainer ? 'diagram-svg' : 'diagram-box';
    // Also inline the SVG directly so MathRenderer/ContentRenderer (pure innerHTML
    // path) can render it without needing to decode any attribute
    wrapper.innerHTML = svgHTML;

    parent.insertBefore(wrapper, svg);
    svg.remove();
  });

  // ── 5. Lone <img> inside <p> → <figure><img /></figure> ──────────────────
  root.querySelectorAll<HTMLParagraphElement>('p').forEach((p) => {
    const children = Array.from(p.childNodes).filter(
      (n) => !(n.nodeType === Node.TEXT_NODE && n.textContent?.trim() === '')
    );
    if (children.length === 1 && (children[0] as HTMLElement).tagName === 'IMG') {
      const figure = document.createElement('figure');
      figure.appendChild(children[0].cloneNode(true));
      p.replaceWith(figure);
    }
  });

  return root.innerHTML;
}

// ── Callout block definitions ─────────────────────────────────────────────────
const CALLOUT_BLOCKS = [
  {
    id: 'info',
    label: 'ℹ️ Info Box',
    title: 'Information',
    html: (text: string) =>
      `<div class="callout-box callout-info">\n  <div class="callout-title">ℹ️ Information</div>\n  <div class="callout-body">${text}</div>\n</div>`,
  },
  {
    id: 'note',
    label: '📝 Notes Box',
    title: 'Note',
    html: (text: string) =>
      `<div class="callout-box callout-note">\n  <div class="callout-title">📝 Note</div>\n  <div class="callout-body">${text}</div>\n</div>`,
  },
  {
    id: 'warning',
    label: '⚠️ Warning Box',
    title: 'Warning',
    html: (text: string) =>
      `<div class="callout-box callout-warning">\n  <div class="callout-title">⚠️ Warning</div>\n  <div class="callout-body">${text}</div>\n</div>`,
  },
  {
    id: 'tip',
    label: '💡 Tip Box',
    title: 'Tip',
    html: (text: string) =>
      `<div class="callout-box callout-tip">\n  <div class="callout-title">💡 Tip</div>\n  <div class="callout-body">${text}</div>\n</div>`,
  },
  {
    id: 'danger',
    label: '🚫 Danger Box',
    title: 'Danger',
    html: (text: string) =>
      `<div class="callout-box callout-danger">\n  <div class="callout-title">🚫 Danger</div>\n  <div class="callout-body">${text}</div>\n</div>`,
  },
  {
    id: 'success',
    label: '✅ Success Box',
    title: 'Key Point',
    html: (text: string) =>
      `<div class="callout-box callout-success">\n  <div class="callout-title">✅ Key Point</div>\n  <div class="callout-body">${text}</div>\n</div>`,
  },
  {
    id: 'definition',
    label: '📖 Definition Box',
    title: 'Definition',
    html: (text: string) =>
      `<div class="callout-box callout-definition">\n  <div class="callout-title">📖 Definition</div>\n  <div class="callout-body">${text}</div>\n</div>`,
  },
  {
    id: 'example',
    label: '🔬 Example Box',
    title: 'Example',
    html: (text: string) =>
      `<div class="callout-box callout-example">\n  <div class="callout-title">🔬 Example</div>\n  <div class="callout-body">${text}</div>\n</div>`,
  },
] as const;

// ── Decorative style block definitions ────────────────────────────────────────
const STYLE_BLOCKS = [
  // ── Dotted border boxes ──────────────────────────────────────────────────
  {
    id: 'dotted-blue',
    label: '🔵 Dotted Blue',
    html: (inner: string) => `<div class="style-block dotted-blue">${inner}</div>`,
  },
  {
    id: 'dotted-purple',
    label: '🟣 Dotted Purple',
    html: (inner: string) => `<div class="style-block dotted-purple">${inner}</div>`,
  },
  {
    id: 'dotted-green',
    label: '🟢 Dotted Green',
    html: (inner: string) => `<div class="style-block dotted-green">${inner}</div>`,
  },
  // ── Dashed border boxes ──────────────────────────────────────────────────
  {
    id: 'dashed-amber',
    label: '🟡 Dashed Amber',
    html: (inner: string) => `<div class="style-block dashed-amber">${inner}</div>`,
  },
  {
    id: 'dashed-red',
    label: '🔴 Dashed Red',
    html: (inner: string) => `<div class="style-block dashed-red">${inner}</div>`,
  },
  // ── Gradient panels ──────────────────────────────────────────────────────
  {
    id: 'gradient-ocean',
    label: '🌊 Ocean Panel',
    html: (inner: string) => `<div class="style-block gradient-ocean">${inner}</div>`,
  },
  {
    id: 'gradient-sunset',
    label: '🌅 Sunset Panel',
    html: (inner: string) => `<div class="style-block gradient-sunset">${inner}</div>`,
  },
  {
    id: 'gradient-forest',
    label: '🌿 Forest Panel',
    html: (inner: string) => `<div class="style-block gradient-forest">${inner}</div>`,
  },
  // ── Pull quote ───────────────────────────────────────────────────────────
  {
    id: 'pull-quote',
    label: '💬 Pull Quote',
    html: (inner: string) => `<div class="style-block pull-quote">${inner}</div>`,
  },
  // ── Highlighted band ────────────────────────────────────────────────────
  {
    id: 'highlight-band',
    label: '✨ Highlight Band',
    html: (inner: string) => `<div class="style-block highlight-band">${inner}</div>`,
  },
  // ── Shadowed card ────────────────────────────────────────────────────────
  {
    id: 'card-shadow',
    label: '🪟 Shadow Card',
    html: (inner: string) => `<div class="style-block card-shadow">${inner}</div>`,
  },
  // ── Code-like mono block ─────────────────────────────────────────────────
  {
    id: 'mono-block',
    label: '📋 Mono Block',
    html: (inner: string) => `<div class="style-block mono-block">${inner}</div>`,
  },
  // ── Parchment / old document ─────────────────────────────────────────────
  {
    id: 'parchment',
    label: '📜 Parchment',
    html: (inner: string) => `<div class="style-block parchment">${inner}</div>`,
  },
  // ── Sticky note ──────────────────────────────────────────────────────────
  {
    id: 'sticky-note',
    label: '📌 Sticky Note',
    html: (inner: string) => `<div class="style-block sticky-note">${inner}</div>`,
  },
  // ── Key formula spotlight ────────────────────────────────────────────────
  {
    id: 'key-formula',
    label: '🔑 Key Formula',
    html: (inner: string) => `<div class="style-block key-formula">${inner}</div>`,
  },
  // ── Chalkboard ───────────────────────────────────────────────────────────
  {
    id: 'chalkboard',
    label: '🖊️ Chalkboard',
    html: (inner: string) => `<div class="style-block chalkboard">${inner}</div>`,
  },
  // ── Neon glow ────────────────────────────────────────────────────────────
  {
    id: 'neon-glow',
    label: '💜 Neon Glow',
    html: (inner: string) => `<div class="style-block neon-glow">${inner}</div>`,
  },
  // ── Ribbon label ─────────────────────────────────────────────────────────
  {
    id: 'ribbon-left',
    label: '🎀 Ribbon Label',
    html: (inner: string) => `<div class="style-block ribbon-left">${inner}</div>`,
  },
  // ── Timeline item ────────────────────────────────────────────────────────
  {
    id: 'timeline-item',
    label: '🕐 Timeline Step',
    html: (inner: string) => `<div class="style-block timeline-item">${inner}</div>`,
  },
  // ── Newspaper column ─────────────────────────────────────────────────────
  {
    id: 'newspaper',
    label: '📰 Newspaper',
    html: (inner: string) => `<div class="style-block newspaper">${inner}</div>`,
  },
  // ── Important stamp ──────────────────────────────────────────────────────
  {
    id: 'stamp-important',
    label: '🔴 Important Stamp',
    html: (inner: string) => `<div class="style-block stamp-important">${inner}</div>`,
  },
] as const;

export default function AdvancedHTMLEditor({ value, onChange }: AdvancedHTMLEditorProps) {
  const [showHTML, setShowHTML] = useState(false);
  const [htmlCode, setHtmlCode] = useState(() => autoEnhanceHtml(normalizeContent(value)));
  const [showCalloutMenu, setShowCalloutMenu] = useState(false);
  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [showCodeMenu, setShowCodeMenu] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showHighlightMenu, setShowHighlightMenu] = useState(false);
  const calloutMenuRef = useRef<HTMLDivElement>(null);
  const styleMenuRef = useRef<HTMLDivElement>(null);
  const codeMenuRef = useRef<HTMLDivElement>(null);
  const colorMenuRef = useRef<HTMLDivElement>(null);
  const highlightMenuRef = useRef<HTMLDivElement>(null);

  // ── Injected <style> element for user-authored CSS ────────────────────────
  // Mirrors ContentRenderer's extractStyles + document.head injection so that
  // custom CSS classes defined in a <style> block render in the WYSIWYG view.
  const editorStyleElRef = useRef<HTMLStyleElement | null>(null);

  // Extract CSS from the current HTML and inject it into document.head
  // whenever the content changes (either from WYSIWYG edits or HTML view).
  useEffect(() => {
    const extractAndInject = (rawHtml: string) => {
      const cssBlocks: string[] = [];
      // Match both raw <style>...</style> and our data-style-block wrappers
      rawHtml.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_m, css: string) => {
        cssBlocks.push(css);
        return '';
      });
      rawHtml.replace(/data-css="([^"]*)"/gi, (_m, css: string) => {
        cssBlocks.push(css.replace(/&quot;/g, '"'));
        return '';
      });
      const combined = cssBlocks.join('\n').trim();
      if (combined) {
        if (!editorStyleElRef.current) {
          const el = document.createElement('style');
          el.setAttribute('data-advanced-editor-styles', 'true');
          document.head.appendChild(el);
          editorStyleElRef.current = el;
        }
        editorStyleElRef.current.textContent = combined;
      } else if (editorStyleElRef.current) {
        editorStyleElRef.current.textContent = '';
      }
    };

    extractAndInject(htmlCode);
  }, [htmlCode]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (editorStyleElRef.current) {
        editorStyleElRef.current.remove();
        editorStyleElRef.current = null;
      }
    };
  }, []);

  // Close dropdowns when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (calloutMenuRef.current && !calloutMenuRef.current.contains(e.target as Node)) {
        setShowCalloutMenu(false);
      }
      if (styleMenuRef.current && !styleMenuRef.current.contains(e.target as Node)) {
        setShowStyleMenu(false);
      }
      if (codeMenuRef.current && !codeMenuRef.current.contains(e.target as Node)) {
        setShowCodeMenu(false);
      }
      if (colorMenuRef.current && !colorMenuRef.current.contains(e.target as Node)) {
        setShowColorMenu(false);
      }
      if (highlightMenuRef.current && !highlightMenuRef.current.contains(e.target as Node)) {
        setShowHighlightMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        codeBlock: false, // disabled in favour of lowlight version
      }),
      Table.configure({ resizable: true }),
      TableRow,
      TableCell,
      TableHeader,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Underline,
      Link.configure({
        openOnClick: false,
        HTMLAttributes: { class: 'text-blue-600 hover:underline' },
      }),
      Image.configure({
        HTMLAttributes: { class: 'max-w-full h-auto' },
      }),
      CodeBlockLowlight.configure({
        lowlight,
        HTMLAttributes: { class: 'code-block' },
      }),
      DivExtension,
      SvgExtension,
      StyleExtension,
      AnnotatedImageExtension,
      ExtendedTextStyle.configure({ mergeNestedSpanStyles: true }),
      Color,
      Highlight.configure({ multicolor: true }),
      Subscript,
      Superscript,
      ...MathExtension,
    ],
    content: autoEnhanceHtml(normalizeContent(value)),
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      onChange(html);
      setHtmlCode(html);
    },
    editorProps: {
      attributes: {
        class: 'prose prose-sm sm:prose lg:prose-lg xl:prose-xl mx-auto focus:outline-none min-h-[400px] p-4',
      },
      transformPastedHTML(html: string) {
        // Auto-apply diagram-box / equation-box / figure classes on paste
        // into the WYSIWYG editor view.
        return autoEnhanceHtml(html);
      },
      handlePaste(view, event) {
        const clipboardData = event.clipboardData;
        if (!clipboardData) return false;

        // ── Handle plain-text SVG paste ──────────────────────────────────────
        // When SVG is copied from a code editor or text file, it lands on the
        // clipboard as text/plain. TipTap won't call transformPastedHTML for
        // plain text, so the SVG gets inserted as literal characters. We
        // intercept this case here.
        const plainText = clipboardData.getData('text/plain').trim();
        const hasHtml   = clipboardData.types.includes('text/html');

        // If the plain text looks like SVG and there is no richer HTML version
        // (or the HTML version is just the same raw SVG text without a wrapper),
        // handle it manually.
        const looksLikeSvg = /^<svg[\s>]/i.test(plainText);

        if (looksLikeSvg) {
          // Parse and normalise the SVG
          const tmpDiv = document.createElement('div');
          tmpDiv.innerHTML = plainText;
          const svgEl = tmpDiv.querySelector('svg');
          if (svgEl) {
            // Make it responsive
            svgEl.setAttribute('width', '100%');
            svgEl.removeAttribute('height');
            svgEl.style.maxWidth = '100%';
            svgEl.style.height   = 'auto';
            svgEl.style.display  = 'block';

            const svgHTML = svgEl.outerHTML;

            // Check whether the HTML clipboard already has a proper wrapper
            // (set by a previous copy from this editor). If so, let TipTap
            // handle it via transformPastedHTML instead.
            if (hasHtml) {
              const htmlText = clipboardData.getData('text/html');
              if (htmlText.includes('data-svg-wrapper') || htmlText.includes('data-svg-b64')) {
                return false; // let the normal HTML paste path handle it
              }
            }

            // Insert as a svgBlock node
            const { state, dispatch } = view;
            const node = state.schema.nodes.svgBlock?.create({ content: svgHTML, class: 'diagram-box' });
            if (node) {
              const tr = state.tr.replaceSelectionWith(node);
              dispatch(tr);
              event.preventDefault();
              return true;
            }
          }
        }

        // ── Handle HTML paste that contains a bare <svg> not yet wrapped ────
        // The browser may have placed HTML on the clipboard that contains raw
        // <svg> markup. transformPastedHTML fires AFTER this handler so the
        // wrapping done there is sufficient — we just let it through.
        return false;
      },
    },
  });

  const selectedBlockContent = (from: number, to: number) => {
    if (!editor) return null;

    let content = editor.state.doc.slice(from, to).content;
    if (!content.firstChild || content.firstChild.isInline) {
      content = Fragment.from(editor.schema.nodes.paragraph.create(null, content));
    }

    return content;
  };

  // ── Toolbar actions ──────────────────────────────────────────────────────
  const addLink = () => {
    const url = window.prompt('Enter URL:');
    if (url) editor?.chain().focus().setLink({ href: url }).run();
  };

  const addImage = () => {
    const url = window.prompt('Enter image URL:');
    if (url) editor?.chain().focus().setImage({ src: url }).run();
  };

  const addTable = () => {
    editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  };

  const addInlineMath = () => {
    const latex = window.prompt('Enter LaTeX formula (e.g., x^2 + y^2 = z^2):');
    if (latex) {
      editor?.chain().focus().insertContent({
        type: 'mathInline',
        attrs: { content: latex },
      }).run();
    }
  };

  const addBlockMath = () => {
    const latex = window.prompt('Enter LaTeX formula for display mode (e.g., \\sum_{i=1}^n i = \\frac{n(n+1)}{2}):');
    if (latex) {
      editor?.chain().focus().insertContent({
        type: 'mathBlock',
        attrs: { content: latex },
      }).run();
    }
  };

  const addMermaidDiagram = () => {
    const diagram = window.prompt(
      'Enter Mermaid diagram code:\n\nExamples:\n- Flowchart: graph TD; A[Start]-->B[Process];\n- Sequence: sequenceDiagram; Alice->>Bob: Hello;'
    );
    if (diagram) {
      editor?.chain().focus().insertContent(
        `<pre><code class="language-mermaid">${diagram}</code></pre>`
      ).run();
    }
  };

  // Insert annotated image — user provides image URL, then can draw bounding boxes
  const addAnnotatedImage = () => {
    const url = window.prompt('Enter image URL for annotation:');
    if (!url?.trim()) return;
    const alt = window.prompt('Alt text (optional):') ?? '';
    editor?.chain().focus().insertContent({
      type: 'annotatedImage',
      attrs: { src: url.trim(), alt, annotations: [] },
    }).run();
  };

  // Insert SVG — accepts raw SVG markup from user and wraps it for proper rendering
  const addSvg = () => {
    const raw = window.prompt('Paste your SVG markup here (<svg ...>...</svg>):');
    if (!raw || !raw.trim().toLowerCase().startsWith('<svg')) return;
    if (!editor) return;

    // Build the wrapper the same way autoEnhanceHtml does
    const tmpDiv = document.createElement('div');
    tmpDiv.innerHTML = raw.trim();
    const svgEl = tmpDiv.querySelector('svg');
    if (!svgEl) return;

    // Make it responsive
    svgEl.setAttribute('width', '100%');
    svgEl.style.maxWidth = '100%';
    svgEl.style.height   = 'auto';
    svgEl.style.display  = 'block';

    const svgHTML = svgEl.outerHTML;

    editor.chain().focus().insertContent({
      type: 'svgBlock',
      attrs: {
        content: svgHTML,
        class: 'diagram-box',
      },
    }).run();
  };

  const addCalloutBlock = (callout: typeof CALLOUT_BLOCKS[number]) => {
    if (!editor) return;

    const { state, view } = editor;
    const { from } = state.selection;

    // ── Check if cursor/selection is already inside this callout type ────────
    // Walk up the DOM from the resolved position to find a callout-box div.
    const resolvedPos = state.doc.resolve(from);
    let insideCallout = false;
    let calloutNodePos = -1;
    let calloutNodeSize = 0;

    // Walk up through ProseMirror node ancestors
    for (let depth = resolvedPos.depth; depth >= 0; depth--) {
      const node = resolvedPos.node(depth);
      const nodeAttrs = node.attrs as { class?: string };
      const cls = nodeAttrs?.class || '';
      if (cls.includes('callout-box')) {
        insideCallout = true;
        calloutNodePos = resolvedPos.start(depth) - 1; // pos of the node itself
        calloutNodeSize = node.nodeSize;
        break;
      }
    }

    // Also check the actual DOM node for cases TipTap doesn't expose via depth
    if (!insideCallout && view.domAtPos) {
      try {
        const domPos = view.domAtPos(from);
        let el = domPos.node as HTMLElement | null;
        if (el?.nodeType === Node.TEXT_NODE) el = el.parentElement;
        while (el && el !== view.dom) {
          if (
            el.classList?.contains('callout-box') &&
            el.classList?.contains(`callout-${callout.id}`)
          ) {
            insideCallout = true;
            // Find the ProseMirror position for this DOM element
            const pos = view.posAtDOM(el, 0);
            calloutNodePos = pos - 1;
            calloutNodeSize = el.outerHTML.length; // rough; we'll use a tr command below
            break;
          }
          el = el.parentElement;
        }
      } catch { /* domAtPos may throw on edge positions */ }
    }

    if (insideCallout && calloutNodePos >= 0) {
      // ── UNWRAP: remove the callout wrapper, keep its inner content ──────────
      const tr = state.tr;
      const calloutNode = state.doc.nodeAt(calloutNodePos);
      if (calloutNode) {
        // Replace the callout node with its children (unwrap)
        tr.replaceWith(calloutNodePos, calloutNodePos + calloutNode.nodeSize, calloutNode.content);
        editor.view.dispatch(tr);
        editor.commands.focus();
      }
      setShowCalloutMenu(false);
      return;
    }

    // ── WRAP: apply the callout around selection (existing behaviour) ─────────
    const { to, empty } = state.selection;

    if (empty) {
      editor
        .chain()
        .focus()
        .insertContent(callout.html('Your content here…'))
        .run();
    } else {
      const content = selectedBlockContent(from, to);
      if (!content) return;

      const template = document.createElement('div');
      template.innerHTML = callout.html('');
      const titleText = template.querySelector('.callout-title')?.textContent || callout.title;
      const paragraph = state.schema.nodes.paragraph.create(null, state.schema.text(titleText));
      const titleNode = state.schema.nodes.div.create(
        { class: 'callout-title' },
        paragraph,
      );
      const bodyNode = state.schema.nodes.div.create(
        { class: 'callout-body' },
        content,
      );
      const wrapper = state.schema.nodes.div.create(
        { class: `callout-box callout-${callout.id}` },
        [titleNode, bodyNode],
      );
      view.dispatch(state.tr.replaceRangeWith(from, to, wrapper));
      editor.commands.focus();
    }

    setShowCalloutMenu(false);
  };

  const addStyleBlock = (style: typeof STYLE_BLOCKS[number]) => {
    if (!editor) return;

    const { state, view } = editor;
    const { from } = state.selection;

    // ── Detect if cursor is already inside this style block ──────────────────
    const resolved = state.doc.resolve(from);
    let insideStyle = false;
    let styleNodePos = -1;

    for (let depth = resolved.depth; depth >= 0; depth--) {
      const node = resolved.node(depth);
      const cls = (node.attrs as { class?: string })?.class || '';
      if (cls.includes('style-block') && cls.includes(style.id)) {
        insideStyle = true;
        styleNodePos = resolved.start(depth) - 1;
        break;
      }
    }

    // DOM fallback
    if (!insideStyle && view.domAtPos) {
      try {
        const domPos = view.domAtPos(from);
        let el = domPos.node as HTMLElement | null;
        if (el?.nodeType === Node.TEXT_NODE) el = el.parentElement;
        while (el && el !== view.dom) {
          if (el.classList?.contains('style-block') && el.classList?.contains(style.id)) {
            insideStyle = true;
            styleNodePos = view.posAtDOM(el, 0) - 1;
            break;
          }
          el = el.parentElement;
        }
      } catch { /* ignore */ }
    }

    if (insideStyle && styleNodePos >= 0) {
      // Unwrap — remove the style wrapper, keep inner content
      const styleNode = state.doc.nodeAt(styleNodePos);
      if (styleNode) {
        const tr = state.tr;
        tr.replaceWith(styleNodePos, styleNodePos + styleNode.nodeSize, styleNode.content);
        editor.view.dispatch(tr);
        editor.commands.focus();
      }
      setShowStyleMenu(false);
      return;
    }

    // Wrap selection or insert empty block
    const { to, empty } = state.selection;
    if (empty) {
      editor.chain().focus().insertContent(style.html('<p>Your content here…</p>')).run();
    } else {
      const content = selectedBlockContent(from, to);
      if (!content) return;

      const wrapper = state.schema.nodes.div.create(
        { class: `style-block ${style.id}` },
        content,
      );
      view.dispatch(state.tr.replaceRangeWith(from, to, wrapper));
      editor.commands.focus();
    }

    setShowStyleMenu(false);
  };

  // Keep textarea value in sync as the user types/pastes raw HTML.
  // We do NOT run autoEnhanceHtml or setContent here — that would mutate the
  // text under the cursor mid-edit, breaking paste and causing cursor jumps.
  // The enhancement + TipTap sync happens when the user toggles back to the
  // WYSIWYG view (see the toggle button handler below).
  const handleHTMLChange = (newHTML: string) => {
    setHtmlCode(newHTML);
    onChange(newHTML);
  };

  // Called when the HTML↔WYSIWYG toggle is clicked.
  const handleViewToggle = () => {
    if (showHTML) {
      // Switching HTML → WYSIWYG: apply enhancements and load into TipTap.
      const enhanced = autoEnhanceHtml(normalizeContent(htmlCode));
      setHtmlCode(enhanced);
      editor?.commands.setContent(enhanced, { emitUpdate: false }); // don't re-trigger onChange
      onChange(enhanced);
    } else {
      // Switching WYSIWYG → HTML: pull the current TipTap HTML into the textarea.
      const current = editor?.getHTML() ?? htmlCode;
      setHtmlCode(current);
    }
    setShowHTML((v) => !v);
  };

  // ── Detect which callout (if any) the cursor is inside ───────────────────
  const activeCalloutId = (() => {
    if (!editor) return null;
    try {
      const { state, view } = editor;
      const { from } = state.selection;
      const resolved = state.doc.resolve(from);
      for (let depth = resolved.depth; depth >= 0; depth--) {
        const node = resolved.node(depth);
        const cls = (node.attrs as { class?: string })?.class || '';
        if (cls.includes('callout-box')) {
          const match = CALLOUT_BLOCKS.find(c => cls.includes(`callout-${c.id}`));
          if (match) return match.id;
        }
      }
      if (view.domAtPos) {
        const domPos = view.domAtPos(from);
        let el = domPos.node as HTMLElement | null;
        if (el?.nodeType === Node.TEXT_NODE) el = el.parentElement;
        while (el && el !== view.dom) {
          if (el.classList?.contains('callout-box')) {
            const match = CALLOUT_BLOCKS.find(c => el!.classList.contains(`callout-${c.id}`));
            if (match) return match.id;
          }
          el = el.parentElement;
        }
      }
    } catch { /* ignore */ }
    return null;
  })();

  // ── Detect which style block (if any) the cursor is inside ───────────────
  const activeStyleId = (() => {
    if (!editor) return null;
    try {
      const { state, view } = editor;
      const { from } = state.selection;
      const resolved = state.doc.resolve(from);
      for (let depth = resolved.depth; depth >= 0; depth--) {
        const node = resolved.node(depth);
        const cls = (node.attrs as { class?: string })?.class || '';
        if (cls.includes('style-block')) {
          const match = STYLE_BLOCKS.find(s => cls.includes(s.id));
          if (match) return match.id;
        }
      }
      if (view.domAtPos) {
        const domPos = view.domAtPos(from);
        let el = domPos.node as HTMLElement | null;
        if (el?.nodeType === Node.TEXT_NODE) el = el.parentElement;
        while (el && el !== view.dom) {
          if (el.classList?.contains('style-block')) {
            const match = STYLE_BLOCKS.find(s => el!.classList.contains(s.id));
            if (match) return match.id;
          }
          el = el.parentElement;
        }
      }
    } catch { /* ignore */ }
    return null;
  })();

  if (!editor) return <div>Loading editor...</div>;

  // Helper for toolbar button class
  const tbBtn = (active = false, extra = '') =>
    `p-2.5 rounded hover:bg-gray-200 transition-colors ${active ? 'bg-gray-300' : ''} ${extra}`;

  return (
    <div className="border border-gray-300 rounded-lg overflow-hidden bg-white">
      {/* ── Toolbar ──────────────────────────────────────────────────────── */}
      <div className="border-b bg-gray-50 p-3 flex flex-wrap gap-1.5">

        {/* View Toggle */}
        <button onClick={handleViewToggle} className={tbBtn(showHTML)} title="Toggle HTML View" type="button">
          {showHTML ? <Eye className="w-5 h-5 text-gray-700" /> : <FileCode className="w-5 h-5 text-gray-700" />}
        </button>

        <div className="w-px bg-gray-400 mx-1" />

        {/* Text Formatting */}
        <button onClick={() => editor.chain().focus().toggleBold().run()} disabled={!editor.can().chain().focus().toggleBold().run()} className={tbBtn(editor.isActive('bold'))} title="Bold" type="button">
          <Bold className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleItalic().run()} className={tbBtn(editor.isActive('italic'))} title="Italic" type="button">
          <Italic className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleUnderline().run()} className={tbBtn(editor.isActive('underline'))} title="Underline" type="button">
          <UnderlineIcon className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleStrike().run()} className={tbBtn(editor.isActive('strike'))} title="Strikethrough" type="button">
          <Strikethrough className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleCode().run()} className={tbBtn(editor.isActive('code'))} title="Inline Code" type="button">
          <Code className="w-5 h-5 text-gray-700" />
        </button>
        {/* Badge / keyboard span */}
        <button
          type="button"
          title="Badge / Keyboard Key (styled span)"
          onClick={() => {
            const { empty } = editor.state.selection;
            if (empty) {
              // No selection — insert placeholder text with the badge mark
              editor.chain().focus()
                .insertContent('<span style="background-color:#f8f9fa;border:1px solid #d1d5db;padding:2px 6px;border-radius:6px;font-family:monospace;">badge</span>')
                .run();
            } else {
              // Wrap selected text with the badge styles via TextStyle mark
              editor.chain().focus()
                .setMark('textStyle', {
                  backgroundColor: '#f8f9fa',
                  border:          '1px solid #d1d5db',
                  padding:         '2px 6px',
                  borderRadius:    '6px',
                  fontFamily:      'monospace',
                })
                .run();
            }
          }}
          className={tbBtn()}
        >
          <span style={{ fontFamily: 'monospace', fontSize: '11px', fontWeight: 700, letterSpacing: '-0.5px', color: '#374151', background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', padding: '1px 4px' }}>
            kbd
          </span>
        </button>

        <div className="w-px bg-gray-400 mx-1" />

        {/* Headings */}
        <button onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} className={tbBtn(editor.isActive('heading', { level: 1 }))} title="Heading 1" type="button">
          <Heading1 className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} className={tbBtn(editor.isActive('heading', { level: 2 }))} title="Heading 2" type="button">
          <Heading2 className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} className={tbBtn(editor.isActive('heading', { level: 3 }))} title="Heading 3" type="button">
          <Heading3 className="w-5 h-5 text-gray-700" />
        </button>

        <div className="w-px bg-gray-400 mx-1" />

        {/* ── Text Color ───────────────────────────────────────────────── */}
        <div className="relative" ref={colorMenuRef}>
          <button
            type="button"
            title="Text Color"
            onMouseDown={(e) => { e.preventDefault(); setShowColorMenu(v => !v); setShowHighlightMenu(false); }}
            className={tbBtn(showColorMenu, 'flex flex-col items-center justify-center gap-0.5')}
          >
            <Palette className="w-4 h-4 text-gray-700" />
            <div className="w-4 h-1 rounded-sm" style={{ background: editor.getAttributes('textStyle').color || '#111827' }} />
          </button>
          {showColorMenu && (
            <div className="absolute left-0 top-full mt-1 z-50 flex flex-wrap gap-1.5 bg-white border border-gray-200 rounded-xl shadow-xl p-3 w-48">
              <p className="w-full text-xs font-semibold text-gray-400 uppercase mb-1">Text Color</p>
              {['#111827','#dc2626','#ea580c','#d97706','#16a34a','#0284c7','#7c3aed','#db2777','#0f766e','#475569','#ffffff','#6b7280'].map(c => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    editor.chain().focus().setColor(c).run();
                    setShowColorMenu(false);
                  }}
                  className="w-7 h-7 rounded-full border-2 hover:scale-110 transition-transform flex-shrink-0"
                  style={{
                    background: c,
                    borderColor: editor.getAttributes('textStyle').color === c ? '#1f2937' : '#e5e7eb',
                    boxShadow: c === '#ffffff' ? 'inset 0 0 0 1px #d1d5db' : undefined,
                  }}
                />
              ))}
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().unsetColor().run(); setShowColorMenu(false); }}
                className="w-7 h-7 rounded-full border border-gray-300 text-xs text-gray-500 hover:bg-gray-100 flex items-center justify-center flex-shrink-0"
                title="Remove color"
              >✕</button>
            </div>
          )}
        </div>

        {/* ── Highlight Color ──────────────────────────────────────────── */}
        <div className="relative" ref={highlightMenuRef}>
          <button
            type="button"
            title="Highlight"
            onMouseDown={(e) => { e.preventDefault(); setShowHighlightMenu(v => !v); setShowColorMenu(false); }}
            className={tbBtn(showHighlightMenu || editor.isActive('highlight'), 'flex flex-col items-center justify-center gap-0.5')}
          >
            <Highlighter className="w-4 h-4 text-gray-700" />
            <div className="w-4 h-1 rounded-sm" style={{ background: editor.getAttributes('highlight').color || '#fef08a' }} />
          </button>
          {showHighlightMenu && (
            <div className="absolute left-0 top-full mt-1 z-50 flex flex-wrap gap-1.5 bg-white border border-gray-200 rounded-xl shadow-xl p-3 w-48">
              <p className="w-full text-xs font-semibold text-gray-400 uppercase mb-1">Highlight</p>
              {['#fef08a','#bbf7d0','#bfdbfe','#f5d0fe','#fed7aa','#fecaca','#e0f2fe','#d1fae5','#fce7f3','#ecfdf5','#fff7ed','#f0f9ff'].map(c => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    editor.chain().focus().setHighlight({ color: c }).run();
                    setShowHighlightMenu(false);
                  }}
                  className="w-7 h-7 rounded-full border-2 hover:scale-110 transition-transform flex-shrink-0"
                  style={{
                    background: c,
                    borderColor: editor.getAttributes('highlight').color === c ? '#1f2937' : '#e5e7eb',
                  }}
                />
              ))}
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().unsetHighlight().run(); setShowHighlightMenu(false); }}
                className="w-7 h-7 rounded-full border border-gray-300 text-xs text-gray-500 hover:bg-gray-100 flex items-center justify-center flex-shrink-0"
                title="Remove highlight"
              >✕</button>
            </div>
          )}
        </div>

        {/* Sub / Sup */}
        <button onClick={() => editor.chain().focus().toggleSubscript().run()} className={tbBtn(editor.isActive('subscript'))} title="Subscript" type="button">
          <SubscriptIcon className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleSuperscript().run()} className={tbBtn(editor.isActive('superscript'))} title="Superscript" type="button">
          <SuperscriptIcon className="w-5 h-5 text-gray-700" />
        </button>

        <div className="w-px bg-gray-400 mx-1" />

        {/* Lists */}
        <button onClick={() => editor.chain().focus().toggleBulletList().run()} className={tbBtn(editor.isActive('bulletList'))} title="Bullet List" type="button">
          <List className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleOrderedList().run()} className={tbBtn(editor.isActive('orderedList'))} title="Numbered List" type="button">
          <ListOrdered className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleBlockquote().run()} className={tbBtn(editor.isActive('blockquote'))} title="Blockquote" type="button">
          <Quote className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().setHorizontalRule().run()} className={tbBtn()} title="Horizontal Rule" type="button">
          <Minus className="w-5 h-5 text-gray-700" />
        </button>

        <div className="w-px bg-gray-400 mx-1" />

        {/* Font size */}
        <select
          title="Font Size"
          className="h-9 px-1.5 rounded border border-gray-300 bg-white text-xs text-gray-700 hover:bg-gray-50 cursor-pointer"
          onChange={(e) => {
            const size = e.target.value;
            if (size) editor.chain().focus().setMark('textStyle', { fontSize: size }).run();
            else editor.chain().focus().unsetMark('textStyle').run();
          }}
        >
          <option value="">Size</option>
          {['0.75rem','0.875rem','1rem','1.125rem','1.25rem','1.5rem','1.75rem','2rem'].map(s => (
            <option key={s} value={s}>{s.replace('rem','')}</option>
          ))}
        </select>
        <button onClick={() => editor.chain().focus().toggleBulletList().run()} className={tbBtn(editor.isActive('bulletList'))} title="Bullet List" type="button">
          <List className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleOrderedList().run()} className={tbBtn(editor.isActive('orderedList'))} title="Numbered List" type="button">
          <ListOrdered className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().toggleBlockquote().run()} className={tbBtn(editor.isActive('blockquote'))} title="Blockquote" type="button">
          <Quote className="w-5 h-5 text-gray-700" />
        </button>

        <div className="w-px bg-gray-400 mx-1" />

        {/* Alignment */}
        <button onClick={() => editor.chain().focus().setTextAlign('left').run()} className={tbBtn(editor.isActive({ textAlign: 'left' }))} title="Align Left" type="button">
          <AlignLeft className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().setTextAlign('center').run()} className={tbBtn(editor.isActive({ textAlign: 'center' }))} title="Align Center" type="button">
          <AlignCenter className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().setTextAlign('right').run()} className={tbBtn(editor.isActive({ textAlign: 'right' }))} title="Align Right" type="button">
          <AlignRight className="w-5 h-5 text-gray-700" />
        </button>

        <div className="w-px bg-gray-400 mx-1" />

        {/* Insert */}
        <button onClick={addLink} className={tbBtn(editor.isActive('link'))} title="Insert Link" type="button">
          <Link2 className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={addImage} className={tbBtn()} title="Insert Image" type="button">
          <ImageIcon className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={addTable} className={tbBtn()} title="Insert Table" type="button">
          <TableIcon className="w-5 h-5 text-gray-700" />
        </button>

        <div className="w-px bg-gray-400 mx-1" />

        {/* Math & Code */}
        <button onClick={addInlineMath} className={tbBtn()} title="Insert Inline Math (LaTeX)" type="button">
          <Sigma className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={addBlockMath} className={tbBtn()} title="Insert Math Block (LaTeX)" type="button">
          <span className="text-lg font-bold text-gray-700">∑</span>
        </button>
        <button onClick={addMermaidDiagram} className={tbBtn()} title="Insert Mermaid Diagram" type="button">
          <GitBranch className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={addSvg} className={tbBtn()} title="Insert SVG Diagram" type="button">
          <SvgIcon className="w-5 h-5 text-indigo-600" />
        </button>
        <button onClick={addAnnotatedImage} className={tbBtn()} title="Insert Annotated Image (bounding boxes)" type="button">
          <ScanSearch className="w-5 h-5 text-violet-600" />
        </button>

        {/* ── Code Block Dropdown ──────────────────────────────────────── */}
        <div className="relative" ref={codeMenuRef}>
          <button
            type="button"
            onClick={() => setShowCodeMenu(v => !v)}
            className={tbBtn(editor.isActive('codeBlock') || showCodeMenu, 'flex items-center gap-1 px-2.5 text-sm font-medium text-gray-700')}
            title="Code Block"
          >
            <FileCode className="w-4 h-4 text-gray-700" />
            <ChevronDown className="w-3 h-3 text-gray-600" />
          </button>

          {showCodeMenu && (
            <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-xl py-2 min-w-[230px]">
              {/* Language picker */}
              <div className="px-3 pb-2 border-b border-gray-100">
                <p className="text-xs font-semibold text-gray-400 uppercase mb-1.5">Language</p>
                <div className="flex flex-wrap gap-1">
                  {['plain','javascript','typescript','python','java','cpp','c','css','html','json','bash','sql','rust','go','ruby','php','swift','kotlin','dart','yaml','markdown'].map(lang => (
                    <button key={lang} type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        if (editor.isActive('codeBlock')) {
                          editor.chain().focus().updateAttributes('codeBlock', { language: lang }).run();
                        } else {
                          editor.chain().focus().toggleCodeBlock({ language: lang }).run();
                        }
                        setShowCodeMenu(false);
                      }}
                      className={`px-2 py-0.5 text-xs rounded font-mono transition-colors ${
                        editor.getAttributes('codeBlock').language === lang
                          ? 'bg-gray-800 text-white'
                          : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >{lang}</button>
                  ))}
                </div>
              </div>
              {/* Theme picker */}
              <div className="px-3 pt-2">
                <p className="text-xs font-semibold text-gray-400 uppercase mb-1.5">Theme</p>
                {[
                  { id: '',            label: '🌑 Catppuccin Dark', bg: '#1e1e2e', fg: '#cdd6f4' },
                  { id: 'theme-dracula', label: '🧛 Dracula',       bg: '#282a36', fg: '#f8f8f2' },
                  { id: 'theme-monokai', label: '🍋 Monokai',       bg: '#272822', fg: '#f8f8f2' },
                  { id: 'theme-github',  label: '🤍 GitHub Light',  bg: '#f6f8fa', fg: '#24292f' },
                  { id: 'theme-ocean',   label: '🌊 Ocean Dark',    bg: '#0d1117', fg: '#e6edf3' },
                  { id: 'theme-solarized', label: '☀️ Solarized',  bg: '#002b36', fg: '#839496' },
                ].map(theme => {
                  const currentClass = (editor.getAttributes('codeBlock').class || '') as string;
                  const isActive = theme.id === '' ? !currentClass : currentClass === theme.id;
                  return (
                    <button key={theme.id} type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        if (!editor.isActive('codeBlock')) {
                          editor.chain().focus().toggleCodeBlock().run();
                        }
                        editor.chain().focus().updateAttributes('codeBlock', {
                          class: theme.id ? `code-block ${theme.id}` : 'code-block',
                        }).run();
                        setShowCodeMenu(false);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded text-xs font-medium mb-0.5 flex items-center gap-2 transition-colors ${
                        isActive ? 'ring-1 ring-gray-400' : 'hover:bg-gray-50'
                      }`}
                      style={{ background: theme.bg, color: theme.fg }}
                    >
                      <span className="w-3 h-3 rounded-full border border-white/30" style={{ background: theme.fg }} />
                      {theme.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="w-px bg-gray-400 mx-1" />

        {/* ── Callout Blocks Dropdown ───────────────────────────────────── */}
        <div className="relative" ref={calloutMenuRef}>
          <button
            type="button"
            onClick={() => setShowCalloutMenu(v => !v)}
            className={tbBtn(showCalloutMenu || !!activeCalloutId, 'flex items-center gap-1 px-3 text-sm font-medium text-gray-700')}
            title="Insert Callout Box"
          >
            📦 <span className="hidden sm:inline">Boxes</span>
            <ChevronDown className="w-3 h-3 text-gray-600" />
          </button>

          {showCalloutMenu && (
            <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-xl py-1 min-w-[220px]">
              {CALLOUT_BLOCKS.map((callout) => {
                const isActive = activeCalloutId === callout.id;
                return (
                  <button
                    key={callout.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addCalloutBlock(callout);
                    }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors flex items-center justify-between gap-2 ${
                      isActive
                        ? 'bg-gray-100 text-gray-900 font-medium'
                        : 'text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    <span>{callout.label}</span>
                    {isActive && (
                      <span className="text-xs text-gray-400 shrink-0">click to remove</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="w-px bg-gray-400 mx-1" />

        {/* ── Styles Dropdown ───────────────────────────────────────────── */}
        <div className="relative" ref={styleMenuRef}>
          <button
            type="button"
            onClick={() => setShowStyleMenu(v => !v)}
            className={tbBtn(showStyleMenu || !!activeStyleId, 'flex items-center gap-1 px-3 text-sm font-medium text-gray-700')}
            title="Decorative Styles"
          >
            <Sparkles className="w-4 h-4 text-gray-700" />
            <span className="hidden sm:inline">Styles</span>
            <ChevronDown className="w-3 h-3 text-gray-600" />
          </button>

          {showStyleMenu && (
            <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-xl py-1 min-w-[230px]">
              {STYLE_BLOCKS.map((style) => {
                const isActive = activeStyleId === style.id;
                return (
                  <button
                    key={style.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addStyleBlock(style);
                    }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors flex items-center justify-between gap-2 ${
                      isActive
                        ? 'bg-gray-100 text-gray-900 font-medium'
                        : 'text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    <span>{style.label}</span>
                    {isActive && (
                      <span className="text-xs text-gray-400 shrink-0">click to remove</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Undo / Redo */}
        <button onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().chain().focus().undo().run()} className="p-2.5 rounded hover:bg-gray-200 disabled:opacity-30 disabled:cursor-not-allowed transition-colors" title="Undo" type="button">
          <Undo className="w-5 h-5 text-gray-700" />
        </button>
        <button onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().chain().focus().redo().run()} className="p-2.5 rounded hover:bg-gray-200 disabled:opacity-30 disabled:cursor-not-allowed transition-colors" title="Redo" type="button">
          <Redo className="w-5 h-5 text-gray-700" />
        </button>
      </div>

      {/* ── Editor Area ───────────────────────────────────────────────────── */}
      {showHTML ? (
        <div className="p-4">
          <textarea
            value={htmlCode}
            onChange={(e) => handleHTMLChange(e.target.value)}
            className="w-full min-h-[400px] p-4 border border-gray-300 rounded-lg font-mono text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            placeholder="Paste your HTML code here..."
          />
          <div className="mt-2 text-xs text-gray-500">
            💡 Tip: You can paste HTML directly here — all formatting, tables, callout boxes and styles will be preserved.
          </div>
        </div>
      ) : (
        <EditorContent editor={editor} className="min-h-[400px] max-h-[700px] overflow-y-auto text-gray-900" />
      )}

      {/* ── Footer hint ──────────────────────────────────────────────────── */}
      <div className="border-t bg-gray-50 px-4 py-2 text-xs text-gray-600">
        <span>
          ✨ <strong>Features:</strong> LaTeX math · Code blocks · Mermaid diagrams · Callout boxes ·{' '}
          Text color <Palette className="w-3 h-3 inline text-purple-500" /> · Highlights <Highlighter className="w-3 h-3 inline text-yellow-500" /> ·{' '}
          Sub/Superscript · Tables · Font size. Click <FileCode className="w-3 h-3 inline" /> for raw HTML.
        </span>
      </div>

      {/* ── ProseMirror + Callout styles ─────────────────────────────────── */}
      <style jsx global>{`
        /* ── Tables ──────────────────────────────────────────────────────── */
        .ProseMirror table {
          border-collapse: collapse;
          margin: 1em 0;
          overflow: hidden;
          table-layout: fixed;
          width: 100%;
        }
        .ProseMirror table td,
        .ProseMirror table th {
          border: 2px solid #cbd5e0;
          box-sizing: border-box;
          min-width: 1em;
          padding: 6px 8px;
          position: relative;
          vertical-align: top;
        }
        .ProseMirror table th {
          background-color: #f7fafc;
          font-weight: bold;
          text-align: left;
        }

        /* ── Typography ──────────────────────────────────────────────────── */
        .ProseMirror p   { margin: 0.5em 0; line-height: 1.75; }
        .ProseMirror h1  {
          font-size: 2em; font-weight: 800; margin: 0.8em 0 0.3em;
          background: linear-gradient(135deg, #1f2937 0%, #7c3aed 50%, #ec4899 100%);
          -webkit-background-clip: text; -webkit-text-fill-color: transparent;
          background-clip: text; letter-spacing: -0.02em;
        }
        .ProseMirror h2  {
          font-size: 1.5em; font-weight: 700; margin: 0.9em 0 0.3em;
          background: linear-gradient(135deg, #059669 0%, #0891b2 60%, #7c3aed 100%);
          -webkit-background-clip: text; -webkit-text-fill-color: transparent;
          background-clip: text; padding-bottom: 0.25em;
          border-bottom: 2px solid #e5e7eb;
        }
        .ProseMirror h3  {
          font-size: 1.2em; font-weight: 700; margin: 0.8em 0 0.3em;
          background: linear-gradient(135deg, #dc2626 0%, #ea580c 50%, #d97706 100%);
          -webkit-background-clip: text; -webkit-text-fill-color: transparent;
          background-clip: text;
        }
        .ProseMirror h4  {
          font-size: 1.05em; font-weight: 600; margin: 0.7em 0 0.3em;
          color: #4338ca;
        }
        .ProseMirror h5  { font-size: 1em; font-weight: 600; margin: 0.6em 0 0.3em; color: #0369a1; }
        .ProseMirror h6  { font-size: 0.9em; font-weight: 600; margin: 0.5em 0 0.3em; color: #374151; }
        .ProseMirror ul  {
          padding-left: 1.6em; margin: 0.5em 0;
          list-style: none;
        }
        .ProseMirror ul li { position: relative; padding-left: 0.4em; margin-bottom: 0.3em; }
        .ProseMirror ul li::before {
          content: '●';
          position: absolute; left: -1.2em;
          color: #7c3aed; font-size: 0.7em; top: 0.3em;
        }
        .ProseMirror ol  { padding-left: 2em; margin: 0.5em 0; }
        .ProseMirror ol li { margin-bottom: 0.3em; }
        .ProseMirror ol li::marker { color: #0284c7; font-weight: 700; }
        .ProseMirror blockquote {
          border-left: 4px solid #7c3aed;
          padding: 0.6em 1em;
          margin: 1em 0;
          background: linear-gradient(90deg, #faf5ff 0%, #ffffff 100%);
          border-radius: 0 8px 8px 0;
          font-style: italic;
          color: #4c1d95;
        }
        .ProseMirror hr {
          border: none;
          height: 2px;
          background: linear-gradient(90deg, #7c3aed, #ec4899, #f59e0b);
          border-radius: 2px;
          margin: 1.5em 0;
        }

        /* ── Code ────────────────────────────────────────────────────────── */
        .ProseMirror code {
          background: linear-gradient(135deg, #fef3c7, #fde68a);
          border-radius: 0.25em;
          color: #92400e;
          font-size: 0.875em;
          padding: 0.15em 0.4em;
          font-weight: 600;
        }
        /* ── Badge / kbd span — inline style-based, no class needed ──────── */
        .ProseMirror span[style*="border-radius"][style*="font-family: monospace"],
        .ProseMirror span[style*="border-radius"][style*="font-family:monospace"] {
          display: inline;
          white-space: nowrap;
        }
        /* ── Code block themes ───────────────────────────────────────────── */
        /* Default: VS Code Dark */
        .ProseMirror pre {
          position: relative;
          background: #1e1e2e;
          border-radius: 10px;
          color: #cdd6f4;
          font-family: 'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Courier New', monospace;
          font-size: 0.875rem;
          line-height: 1.7;
          padding: 1.25em 1.5em;
          margin: 1.25em 0;
          border: 1px solid #313244;
          box-shadow: 0 4px 20px rgba(0,0,0,0.3);
          overflow-x: auto;
        }
        /* Theme: Dracula */
        .ProseMirror pre.theme-dracula {
          background: #282a36;
          border-color: #44475a;
          color: #f8f8f2;
          box-shadow: 0 4px 20px rgba(189,147,249,0.15);
        }
        /* Theme: Monokai */
        .ProseMirror pre.theme-monokai {
          background: #272822;
          border-color: #3e3d32;
          color: #f8f8f2;
          box-shadow: 0 4px 20px rgba(166,226,46,0.1);
        }
        /* Theme: GitHub Light */
        .ProseMirror pre.theme-github {
          background: #f6f8fa;
          border-color: #d0d7de;
          color: #24292f;
          box-shadow: 0 2px 8px rgba(0,0,0,0.08);
        }
        /* Theme: Ocean Dark */
        .ProseMirror pre.theme-ocean {
          background: #0d1117;
          border-color: #30363d;
          color: #e6edf3;
          box-shadow: 0 4px 20px rgba(88,166,255,0.1);
          border-left: 4px solid #388bfd;
        }
        /* Theme: Solarized */
        .ProseMirror pre.theme-solarized {
          background: #002b36;
          border-color: #073642;
          color: #839496;
          box-shadow: 0 4px 20px rgba(42,161,152,0.15);
          border-left: 4px solid #2aa198;
        }
        /* Language badge */
        .ProseMirror pre::before {
          content: attr(data-language);
          position: absolute;
          top: 0.5em;
          right: 0.75em;
          font-size: 0.7rem;
          font-family: -apple-system, sans-serif;
          font-weight: 600;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          opacity: 0.5;
          color: inherit;
        }
        .ProseMirror pre code {
          background: none;
          color: inherit;
          font-size: inherit;
          padding: 0;
          font-weight: 400;
        }
        /* ── Text color & highlight ──────────────────────────────────────── */
        .ProseMirror mark {
          border-radius: 3px;
          padding: 0.05em 0.15em;
        }

        /* ── Images ──────────────────────────────────────────────────────── */
        .ProseMirror img { max-width: 100%; height: auto; margin: 1em 0; }

        /* ── SVG block node ──────────────────────────────────────────────── */
        /* The svgBlock atom node renders as a div[data-svg-wrapper] */
        .ProseMirror [data-svg-wrapper] {
          display: block;
          margin: 1.25em 0;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 1em;
          background: #ffffff;
          box-shadow: 0 2px 10px rgba(0,0,0,0.06);
          cursor: pointer;
          user-select: none;
          overflow: hidden;
        }
        .ProseMirror [data-svg-wrapper].diagram-svg {
          margin: 0;
          border: 0;
          border-radius: 0;
          padding: 0;
          background: transparent;
          box-shadow: none;
          overflow: visible;
        }
        .ProseMirror [data-svg-wrapper]:hover {
          border-color: #818cf8;
          box-shadow: 0 0 0 2px rgba(129,140,248,0.3);
        }
        .ProseMirror [data-svg-wrapper].diagram-svg:hover {
          border: 0;
          box-shadow: none;
        }
        /* When the node is selected (ProseMirror adds .ProseMirror-selectednode) */
        .ProseMirror [data-svg-wrapper].ProseMirror-selectednode {
          outline: 3px solid #6366f1;
          outline-offset: 2px;
        }
        .ProseMirror [data-svg-wrapper] svg {
          display: block;
          max-width: 100%;
          height: auto;
          overflow: visible;
        }
        /*
         * Prevent Tailwind prose / global color rules from cascading into SVG
         * children via the CSS "color" property (which SVG elements inherit
         * and can pick up via fill="currentColor").
         *
         * We only revert "color" — NOT "fill" or "stroke" — because:
         *   • Presentation attributes (fill="blue") are promoted to inline
         *     styles by promoteSvgColors(), which always wins the cascade.
         *   • CSS-class-based styles from the SVG's own <style> block (e.g.
         *     .water { fill: #29b6f6 }) must NOT be overridden — reverting
         *     fill/stroke would have higher specificity than those classes
         *     and would silently block them.
         */
        .ProseMirror [data-svg-wrapper] svg *,
        .ProseMirror .diagram-box svg *,
        .ProseMirror .figure-box svg * {
          color: revert;
        }

        /* ── Figures & diagram boxes ─────────────────────────────────────── */
        .ProseMirror figure {
          margin: 1.25em 0;
          padding: 0;
          display: block;
        }
        .ProseMirror figure img,
        .ProseMirror figure svg {
          display: block;
          max-width: 100%;
          height: auto;
          margin: 0 auto;
        }
        .ProseMirror figcaption {
          text-align: center;
          font-style: italic;
          font-size: 0.875rem;
          color: #6b7280;
          margin-top: 0.4em;
          line-height: 1.5;
        }
        .ProseMirror .diagram-box,
        .ProseMirror .figure-box,
        .ProseMirror .diagram-container {
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 1.25em;
          margin: 1.25em 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          box-shadow: 0 2px 10px rgba(0,0,0,0.04);
          overflow-x: auto;
        }
        .ProseMirror .diagram-box svg,
        .ProseMirror .figure-box svg,
        .ProseMirror .diagram-container svg,
        .ProseMirror .diagram-box img,
        .ProseMirror .figure-box img,
        .ProseMirror .diagram-container img {
          display: block;
          max-width: 100%;
          height: auto;
        }
        .ProseMirror .diagram-caption-text,
        .ProseMirror .diagram-caption {
          font-size: 0.875rem;
          color: #64748b;
          margin-top: 0.75em;
          text-align: center;
          font-style: italic;
          line-height: 1.5;
        }
        .ProseMirror .equation-box,
        .ProseMirror .formula-box,
        .ProseMirror .math-box,
        .ProseMirror .formula-block {
          background: #eff6ff;
          border: 1px solid #bfdbfe;
          border-radius: 8px;
          padding: 0.9em 1.2em;
          margin: 1.25em 0;
          overflow-x: auto;
          text-align: center;
        }
        .ProseMirror .derivation-box,
        .ProseMirror .derivation-step {
          background: #f8fafc;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          padding: 1.2em 1.4em;
          margin: 1.25em 0;
        }
        .ProseMirror .concept-box {
          background: #f0f9ff;
          border-left: 4px solid #0284c7;
          padding: 1.1em 1.35em;
          margin: 1.5em 0;
          border-radius: 0 8px 8px 0;
        }

        /* ── Math ────────────────────────────────────────────────────────── */
        .ProseMirror .math-inline,
        .ProseMirror .math-display {
          cursor: pointer;
          padding: 0.2em 0.4em;
          border-radius: 0.25em;
        }
        .ProseMirror .math-inline:hover,
        .ProseMirror .math-display:hover { background-color: #f0f0f0; }
        .ProseMirror .math-display { display: block; margin: 1em 0; text-align: center; }

        /* ── Syntax highlighting — full token set ────────────────────────── */
        /* Default (VS Code Dark / Catppuccin) */
        .ProseMirror .hljs-comment,
        .ProseMirror .hljs-quote        { color: #6c7086; font-style: italic; }
        .ProseMirror .hljs-keyword,
        .ProseMirror .hljs-selector-tag,
        .ProseMirror .hljs-built_in     { color: #cba6f7; font-weight: 600; }
        .ProseMirror .hljs-string,
        .ProseMirror .hljs-template-string,
        .ProseMirror .hljs-template-variable { color: #a6e3a1; }
        .ProseMirror .hljs-number,
        .ProseMirror .hljs-literal      { color: #fab387; }
        .ProseMirror .hljs-function,
        .ProseMirror .hljs-title        { color: #89dceb; font-weight: 600; }
        .ProseMirror .hljs-variable,
        .ProseMirror .hljs-name         { color: #cdd6f4; }
        .ProseMirror .hljs-type,
        .ProseMirror .hljs-class        { color: #f9e2af; font-weight: 600; }
        .ProseMirror .hljs-attr,
        .ProseMirror .hljs-attribute    { color: #89b4fa; }
        .ProseMirror .hljs-tag          { color: #f38ba8; }
        .ProseMirror .hljs-symbol,
        .ProseMirror .hljs-bullet       { color: #f5c2e7; }
        .ProseMirror .hljs-operator,
        .ProseMirror .hljs-punctuation  { color: #94e2d5; }
        .ProseMirror .hljs-deletion     { color: #f38ba8; background: rgba(243,139,168,0.15); }
        .ProseMirror .hljs-addition     { color: #a6e3a1; background: rgba(166,227,161,0.15); }
        .ProseMirror .hljs-emphasis     { font-style: italic; }
        .ProseMirror .hljs-strong       { font-weight: 700; }
        .ProseMirror .hljs-link         { color: #89b4fa; text-decoration: underline; }
        .ProseMirror .hljs-regexp       { color: #f5c2e7; }
        .ProseMirror .hljs-meta,
        .ProseMirror .hljs-meta-keyword { color: #6c7086; }
        .ProseMirror .hljs-section      { color: #cba6f7; font-weight: 700; }
        .ProseMirror .hljs-selector-id,
        .ProseMirror .hljs-selector-class { color: #fab387; }

        /* Dracula theme overrides */
        .ProseMirror pre.theme-dracula .hljs-keyword  { color: #ff79c6; }
        .ProseMirror pre.theme-dracula .hljs-string   { color: #f1fa8c; }
        .ProseMirror pre.theme-dracula .hljs-function { color: #50fa7b; }
        .ProseMirror pre.theme-dracula .hljs-number   { color: #bd93f9; }
        .ProseMirror pre.theme-dracula .hljs-comment  { color: #6272a4; }
        .ProseMirror pre.theme-dracula .hljs-type     { color: #8be9fd; }
        .ProseMirror pre.theme-dracula .hljs-attr     { color: #50fa7b; }

        /* Monokai theme overrides */
        .ProseMirror pre.theme-monokai .hljs-keyword  { color: #f92672; }
        .ProseMirror pre.theme-monokai .hljs-string   { color: #e6db74; }
        .ProseMirror pre.theme-monokai .hljs-function { color: #a6e22e; }
        .ProseMirror pre.theme-monokai .hljs-number   { color: #ae81ff; }
        .ProseMirror pre.theme-monokai .hljs-comment  { color: #75715e; }
        .ProseMirror pre.theme-monokai .hljs-type     { color: #66d9e8; }

        /* GitHub Light theme overrides */
        .ProseMirror pre.theme-github .hljs-keyword   { color: #cf222e; }
        .ProseMirror pre.theme-github .hljs-string    { color: #0a3069; }
        .ProseMirror pre.theme-github .hljs-function  { color: #8250df; }
        .ProseMirror pre.theme-github .hljs-number    { color: #0550ae; }
        .ProseMirror pre.theme-github .hljs-comment   { color: #6e7781; font-style: italic; }
        .ProseMirror pre.theme-github .hljs-type      { color: #953800; }
        .ProseMirror pre.theme-github .hljs-attr      { color: #116329; }
        .ProseMirror pre.theme-github .hljs-tag       { color: #116329; }

        /* Ocean Dark theme overrides */
        .ProseMirror pre.theme-ocean .hljs-keyword    { color: #388bfd; }
        .ProseMirror pre.theme-ocean .hljs-string     { color: #56d364; }
        .ProseMirror pre.theme-ocean .hljs-function   { color: #d2a8ff; }
        .ProseMirror pre.theme-ocean .hljs-number     { color: #f78166; }
        .ProseMirror pre.theme-ocean .hljs-comment    { color: #8b949e; }

        /* Solarized theme overrides */
        .ProseMirror pre.theme-solarized .hljs-keyword  { color: #859900; }
        .ProseMirror pre.theme-solarized .hljs-string   { color: #2aa198; }
        .ProseMirror pre.theme-solarized .hljs-function { color: #268bd2; }
        .ProseMirror pre.theme-solarized .hljs-number   { color: #d33682; }
        .ProseMirror pre.theme-solarized .hljs-comment  { color: #586e75; }

        /* ── Callout boxes (editor view) ─────────────────────────────────── */
        .ProseMirror .callout-box {
          border-radius: 8px;
          padding: 14px 16px;
          margin: 12px 0;
          border-left-width: 4px;
          border-left-style: solid;
        }
        .ProseMirror .callout-title {
          font-weight: 700;
          font-size: 0.875rem;
          margin-bottom: 6px;
          margin-top: 0;
          letter-spacing: 0.01em;
        }
        .ProseMirror .callout-body {
          font-size: 0.9rem;
          line-height: 1.6;
        }
        /* Beat prose p/li color overrides inside callouts */
        .ProseMirror .callout-box p,
        .ProseMirror .callout-box li,
        .ProseMirror .callout-box div,
        .ProseMirror .callout-box span { color: inherit !important; }

        /* Info — blue */
        .ProseMirror .callout-info {
          background: #eff6ff !important;
          border-left-color: #3b82f6 !important;
          color: #1e3a5f !important;
        }
        .ProseMirror .callout-info .callout-title { color: #1d4ed8 !important; }

        /* Note — purple */
        .ProseMirror .callout-note {
          background: #faf5ff !important;
          border-left-color: #8b5cf6 !important;
          color: #3b1f6e !important;
        }
        .ProseMirror .callout-note .callout-title { color: #7c3aed !important; }

        /* Warning — amber */
        .ProseMirror .callout-warning {
          background: #fffbeb !important;
          border-left-color: #f59e0b !important;
          color: #5c3d00 !important;
        }
        .ProseMirror .callout-warning .callout-title { color: #d97706 !important; }

        /* Tip — teal */
        .ProseMirror .callout-tip {
          background: #f0fdfa !important;
          border-left-color: #14b8a6 !important;
          color: #134e4a !important;
        }
        .ProseMirror .callout-tip .callout-title { color: #0d9488 !important; }

        /* Danger — red */
        .ProseMirror .callout-danger {
          background: #fff1f2 !important;
          border-left-color: #ef4444 !important;
          color: #4c0519 !important;
        }
        .ProseMirror .callout-danger .callout-title { color: #dc2626 !important; }

        /* Success / Key Point — green */
        .ProseMirror .callout-success {
          background: #f0fdf4 !important;
          border-left-color: #22c55e !important;
          color: #14532d !important;
        }
        .ProseMirror .callout-success .callout-title { color: #16a34a !important; }

        /* Definition — indigo */
        .ProseMirror .callout-definition {
          background: #eef2ff !important;
          border-left-color: #6366f1 !important;
          color: #1e1b4b !important;
        }
        .ProseMirror .callout-definition .callout-title { color: #4338ca !important; }

        /* Example — orange */
        .ProseMirror .callout-example {
          background: #fff7ed !important;
          border-left-color: #f97316 !important;
          color: #431407 !important;
        }
        .ProseMirror .callout-example .callout-title { color: #ea580c !important; }

        /* ── Decorative style blocks ─────────────────────────────────────── */
        /* Base */
        .ProseMirror .style-block {
          margin: 1.25em 0;
          padding: 1em 1.25em;
          border-radius: 8px;
        }
        .ProseMirror .style-block p,
        .ProseMirror .style-block li { color: inherit !important; }

        /* Dotted borders */
        .ProseMirror .dotted-blue {
          border: 2.5px dotted #3b82f6;
          background: #eff6ff;
          color: #1e40af;
        }
        .ProseMirror .dotted-purple {
          border: 2.5px dotted #8b5cf6;
          background: #faf5ff;
          color: #4c1d95;
        }
        .ProseMirror .dotted-green {
          border: 2.5px dotted #22c55e;
          background: #f0fdf4;
          color: #14532d;
        }

        /* Dashed borders */
        .ProseMirror .dashed-amber {
          border: 2.5px dashed #f59e0b;
          background: #fffbeb;
          color: #78350f;
        }
        .ProseMirror .dashed-red {
          border: 2.5px dashed #ef4444;
          background: #fff1f2;
          color: #7f1d1d;
        }

        /* Gradient panels */
        .ProseMirror .gradient-ocean {
          background: linear-gradient(135deg, #e0f2fe 0%, #dbeafe 50%, #ede9fe 100%);
          border-left: 4px solid #0284c7;
          color: #0c4a6e;
        }
        .ProseMirror .gradient-sunset {
          background: linear-gradient(135deg, #fff7ed 0%, #fef3c7 50%, #ffe4e6 100%);
          border-left: 4px solid #f97316;
          color: #7c2d12;
        }
        .ProseMirror .gradient-forest {
          background: linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 50%, #e0f2fe 100%);
          border-left: 4px solid #059669;
          color: #064e3b;
        }

        /* Pull quote */
        .ProseMirror .pull-quote {
          border-left: 5px solid #7c3aed;
          border-right: 5px solid #7c3aed;
          background: linear-gradient(90deg, #faf5ff, #ffffff, #faf5ff);
          text-align: center;
          font-size: 1.1em;
          font-style: italic;
          color: #4c1d95;
          padding: 1.25em 2em;
        }

        /* Highlight band */
        .ProseMirror .highlight-band {
          background: linear-gradient(90deg, #fef08a 0%, #fde68a 100%);
          border-radius: 6px;
          padding: 0.75em 1.25em;
          color: #78350f;
          border: 1px solid #fcd34d;
        }

        /* Shadow card */
        .ProseMirror .card-shadow {
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 12px;
          box-shadow: 0 4px 16px rgba(0,0,0,0.10), 0 1px 4px rgba(0,0,0,0.06);
          padding: 1.25em 1.5em;
          color: #1e293b;
        }

        /* Mono block */
        .ProseMirror .mono-block {
          background: #0f172a;
          border-radius: 8px;
          padding: 1em 1.5em;
          color: #e2e8f0;
          font-family: 'JetBrains Mono', 'Fira Code', monospace;
          font-size: 0.9em;
          border: 1px solid #1e293b;
        }
        .ProseMirror .mono-block p { color: #e2e8f0 !important; }

        /* ── Semantic / educational styles ──────────────────────────────── */
        /* Parchment — aged paper, serif, warm sepia */
        .ProseMirror .parchment {
          background: linear-gradient(135deg, #fdf6e3 0%, #f5e6c8 40%, #ede0b8 100%);
          border: 1px solid #c9a96e;
          border-radius: 4px;
          color: #3b2a1a;
          font-family: 'Georgia', 'Times New Roman', serif;
          font-size: 1.02em;
          padding: 1.4em 1.8em;
          box-shadow: inset 0 0 40px rgba(139,100,20,0.08), 2px 2px 8px rgba(0,0,0,0.12);
          letter-spacing: 0.01em;
          line-height: 1.8;
        }
        .ProseMirror .parchment p { color: #3b2a1a !important; }

        /* Sticky note — yellow with tape pin */
        .ProseMirror .sticky-note {
          background: linear-gradient(160deg, #fef9c3 60%, #fde68a 100%);
          border-top: 3px solid #f59e0b;
          border-radius: 2px 8px 8px 8px;
          color: #1c1917;
          padding: 1.5em 1.4em 1.4em;
          box-shadow: 3px 4px 12px rgba(0,0,0,0.15), inset 0 -2px 6px rgba(245,158,11,0.15);
          font-family: 'Georgia', serif;
          line-height: 1.75;
          position: relative;
        }
        .ProseMirror .sticky-note p { color: #1c1917 !important; }

        /* Key formula — deep indigo spotlight */
        .ProseMirror .key-formula {
          background: linear-gradient(135deg, #1e1b4b, #312e81);
          border: 2px solid #6366f1;
          border-radius: 10px;
          color: #e0e7ff;
          padding: 1.25em 1.75em;
          text-align: center;
          box-shadow: 0 0 20px rgba(99,102,241,0.25), 0 4px 16px rgba(0,0,0,0.3);
          font-size: 1.05em;
          line-height: 1.8;
        }
        .ProseMirror .key-formula p { color: #e0e7ff !important; }

        /* Chalkboard — dark green chalk */
        .ProseMirror .chalkboard {
          background: linear-gradient(160deg, #1a3a2a 0%, #1f4433 50%, #1a3a2a 100%);
          border: 3px solid #2d5a3d;
          border-radius: 6px;
          color: #f0ede8;
          padding: 1.4em 1.8em;
          box-shadow: inset 0 0 60px rgba(0,0,0,0.3), 0 4px 16px rgba(0,0,0,0.25);
          font-family: 'Georgia', serif;
          line-height: 1.8;
          letter-spacing: 0.02em;
          text-shadow: 0 0 8px rgba(255,255,255,0.15);
        }
        .ProseMirror .chalkboard p { color: #f0ede8 !important; }

        /* Neon glow — cyberpunk purple */
        .ProseMirror .neon-glow {
          background: #0d0d1a;
          border: 1.5px solid #a855f7;
          border-radius: 8px;
          color: #e9d5ff;
          padding: 1.2em 1.5em;
          box-shadow: 0 0 12px rgba(168,85,247,0.4), 0 0 30px rgba(168,85,247,0.15), inset 0 0 20px rgba(168,85,247,0.05);
          line-height: 1.75;
        }
        .ProseMirror .neon-glow p { color: #e9d5ff !important; }

        /* Ribbon label — left-side bold purple ribbon */
        .ProseMirror .ribbon-left {
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-left: 8px solid #7c3aed;
          border-radius: 0 10px 10px 0;
          padding: 1.1em 1.4em;
          position: relative;
          box-shadow: -4px 0 0 #a78bfa, 2px 4px 12px rgba(0,0,0,0.06);
          color: #1e1b4b;
          line-height: 1.75;
        }
        .ProseMirror .ribbon-left p { color: #1e1b4b !important; }

        /* Timeline step */
        .ProseMirror .timeline-item {
          background: #f0f9ff;
          border-left: 3px solid #0284c7;
          border-radius: 0 8px 8px 0;
          padding: 1em 1.25em 1em 1.75em;
          position: relative;
          margin: 1.25em 0;
          color: #0c4a6e;
        }
        .ProseMirror .timeline-item p { color: #0c4a6e !important; }

        /* Newspaper column */
        .ProseMirror .newspaper {
          background: #fffef7;
          border: 1px solid #d4c5a0;
          border-top: 4px double #8b7355;
          border-radius: 4px;
          padding: 1.2em 1.5em;
          column-count: 2;
          column-gap: 2em;
          column-rule: 1px solid #d4c5a0;
          font-family: 'Georgia', serif;
          font-size: 0.93em;
          color: #2c2416;
          line-height: 1.7;
        }
        .ProseMirror .newspaper p { color: #2c2416 !important; }

        /* Important stamp */
        .ProseMirror .stamp-important {
          background: linear-gradient(135deg, #fff1f2, #ffe4e6);
          border: 2.5px solid #ef4444;
          border-radius: 8px;
          color: #7f1d1d;
          padding: 1.1em 1.4em 1.1em 4.5em;
          position: relative;
          box-shadow: 0 4px 16px rgba(239,68,68,0.1);
          line-height: 1.75;
        }
        .ProseMirror .stamp-important p { color: #7f1d1d !important; }
      `}</style>
    </div>
  );
}

'use client';

// src/components/ContentRenderer.tsx

import { useLayoutEffect, useRef, useCallback } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { renderAnnotatedImages } from '@/extensions/AnnotatedImageExtension';

interface ContentRendererProps {
  content: string;
  className?: string;
}

/**
 * Fix SVG colors so they render correctly inside Tailwind prose containers.
 *
 * The problem: SVG presentation attributes (fill="blue") have lower CSS
 * specificity than *any* author stylesheet rule. Tailwind prose sets
 * `color: #111827` on everything, which browsers use as `currentColor`,
 * overriding SVG fills. Elements with NO fill attribute get the prose
 * color applied as their fill, turning them black.
 *
 * The solution (two-step):
 *
 * 1. BEFORE CSS can run: read each element's fill/stroke directly from its
 *    HTML attribute (the ground truth set by the author). Promote those
 *    values to inline styles — inline styles always beat any cascade rule.
 *
 * 2. For elements with NO explicit fill attribute (SVG default = black):
 *    explicitly set fill:"black" as an inline style. This sounds redundant
 *    but it prevents the prose `color` value from being used as `currentColor`
 *    and overriding the correct SVG default.
 *
 * 3. Break the prose `color` cascade on the SVG root by setting
 *    color:"black" on it — this stops currentColor from picking up #111827
 *    for child elements that use currentColor or have no fill set.
 */
function promoteSvgColors(svgEl: SVGSVGElement | Element): void {
  const COLOR_ATTRS = ['fill', 'stroke'] as const;
  const SVG_SPECIFIC_ATTRS = ['stop-color', 'flood-color', 'lighting-color'] as const;
  const TEXT_STYLE_ATTRS = ['font-size', 'font-weight', 'font-family', 'text-anchor', 'dominant-baseline'] as const;
  const SKIP_TAGS = new Set(['defs', 'linearGradient', 'radialGradient', 'stop', 'pattern', 'symbol', 'marker']);
  const TEXT_TAGS = new Set(['text', 'tspan', 'textPath']);

  // Step 3: reset `color` on the SVG root so currentColor = black (SVG default),
  // not the prose text color (#111827 or whatever the page uses).
  (svgEl as HTMLElement).style.setProperty('color', 'black');
  (svgEl as HTMLElement).style.setProperty('color-scheme', 'light');

  const elements: Element[] = Array.from(svgEl.querySelectorAll('*'));

  elements.forEach((el) => {
    const tag = el.tagName.toLowerCase();

    // SVG-specific attrs (stop-color etc.) — always promote if present
    SVG_SPECIFIC_ATTRS.forEach((attr) => {
      const val = el.getAttribute(attr);
      if (val) (el as HTMLElement).style.setProperty(attr, val);
    });

    // Skip structural/def elements — their fills are referenced, not rendered directly
    if (SKIP_TAGS.has(tag)) return;

    // Skip elements that have a class attribute or inline style — they may
    // be styled via CSS classes from the SVG's internal <style> block.
    // Setting inline fill/stroke here would override those classes.
    if (el.hasAttribute('class') || el.getAttribute('style')) return;

    // Step 1: promote explicit fill/stroke attrs to inline styles
    COLOR_ATTRS.forEach((attr) => {
      const val = el.getAttribute(attr);
      if (val === null) {
        // Step 2: no attribute set — lock in the SVG default explicitly
        // so prose `color` cascade can't override it via currentColor.
        // SVG fill default = black, stroke default = none.
        if (attr === 'fill') {
          (el as HTMLElement).style.setProperty('fill', 'black');
        }
      } else if (val === 'none') {
        (el as HTMLElement).style.setProperty(attr, 'none');
      } else if (val === 'currentColor') {
        // currentColor will now pick up 'black' from the SVG root — correct.
      } else if (val === 'inherit') {
        // Leave as-is — will inherit from parent element inside SVG.
      } else {
        // Explicit color value (hex, rgb, named color, url() gradient ref)
        (el as HTMLElement).style.setProperty(attr, val);
      }
    });

    // Promote typographic attrs on text elements
    if (TEXT_TAGS.has(tag)) {
      TEXT_STYLE_ATTRS.forEach((attr) => {
        const val = el.getAttribute(attr);
        if (val) (el as HTMLElement).style.setProperty(attr, val);
      });
    }
  });
}

/**
 * Extract <style>...</style> blocks from an HTML string.
 * Returns the combined CSS text and the HTML with <style> tags removed.
 */
function extractStyles(html: string): { css: string; html: string } {
  const styleBlocks: string[] = [];
  const stripped = html.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_match, css) => {
    styleBlocks.push(css);
    return '';
  });

  const parsed = document.createElement('div');
  parsed.innerHTML = stripped;
  parsed.querySelectorAll<HTMLElement>('[data-style-block][data-css]').forEach((styleBlock) => {
    const css = styleBlock.getAttribute('data-css');
    if (css) styleBlocks.push(css);
  });

  return { css: styleBlocks.join('\n'), html: stripped };
}

function restoreKaTeXMarkup(container: HTMLElement): void {
  container.querySelectorAll<HTMLElement>('[data-katex-html-b64]').forEach((wrapper) => {
    try {
      const encoded = wrapper.getAttribute('data-katex-html-b64');
      if (!encoded) return;
      const binary = atob(encoded);
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      const template = document.createElement('template');
      template.innerHTML = new TextDecoder().decode(bytes);
      wrapper.replaceWith(template.content);
    } catch (error) {
      console.error('Failed to restore KaTeX markup:', error);
    }
  });
}

/**
 * Extract <style> blocks from inside an <svg> and re-inject them as regular
 * HTML <style> elements placed before the SVG.
 *
 * <style> elements inside SVG (SVGStyleElement) inserted via innerHTML are
 * not reliably processed by the browser's CSS engine. Moving the CSS to an
 * HTML <style> element guarantees it gets applied to the SVG's CSS classes.
 */
function extractSvgStylesToHtml(container: HTMLElement): void {
  const svg = container.querySelector('svg');
  if (!svg) return;
  const styleEls = svg.querySelectorAll('style');
  styleEls.forEach((styleEl) => {
    const css = styleEl.textContent ?? '';
    if (!css.trim()) return;
    const htmlStyle = document.createElement('style');
    htmlStyle.setAttribute('data-svg-inline-styles', 'true');
    htmlStyle.textContent = css;
    container.insertBefore(htmlStyle, svg);
    styleEl.remove();
  });
}

/**
 * Strip <html>, <head>, <body> wrapper tags so only the body content remains.
 * Keeps everything inside <body>...</body> if present, otherwise returns as-is.
 */
function extractBodyContent(html: string): string {
  // Remove <!DOCTYPE ...> and <html ...> opening/closing tags
  let content = html
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<html[^>]*>/gi, '')
    .replace(/<\/html>/gi, '');

  // Remove <head>...</head> entirely (including scripts/links inside it)
  content = content.replace(/<head[\s\S]*?<\/head>/gi, '');

  // If there's a <body>, keep only its contents
  const bodyMatch = content.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) return bodyMatch[1];

  return content;
}

/**
 * Render all math in an HTML string.
 * Pure string → string transformation; never touches the DOM.
 */
function renderMathInHtml(rawHtml: string): string {
  let html = rawHtml.replace(/\\\\/g, '\\');

  // ── 1. TipTap data-type format ────────────────────────────────────────────
  html = html.replace(
    /<div[^>]*data-type="math-display"[^>]*data-content="([^"]{0,2000})"[^>]*>[\s\S]*?<\/div>/g,
    (_match, rawLatex) => {
      try {
        const latex = rawLatex.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
        if (!latex) return _match;
        return `<div class="math-block math-rendered">${katex.renderToString(latex, { displayMode: true, throwOnError: false, strict: false })}</div>`;
      } catch { return `<div class="math-error">${rawLatex}</div>`; }
    },
  );

  html = html.replace(
    /<span[^>]*data-type="math-inline"[^>]*data-content="([^"]{0,500})"[^>]*>[\s\S]*?<\/span>/g,
    (_match, rawLatex) => {
      try {
        const latex = rawLatex.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
        if (!latex) return _match;
        return `<span class="math-inline math-rendered">${katex.renderToString(latex, { displayMode: false, throwOnError: false, strict: false })}</span>`;
      } catch { return `<span class="math-error">${rawLatex}</span>`; }
    },
  );

  // ── 2. LaTeX delimiter formats ────────────────────────────────────────────
  // Always process all delimiter formats. The TipTap data-type patterns above
  // already consumed those nodes; the delimiter patterns below won't accidentally
  // re-match KaTeX output (which contains no $, \[, or \( sequences).
  const decodeEntities = (s: string) =>
    s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

  html = html.replace(/\\\[([\s\S]{0,2000}?)\\\]/g, (_match, latex) => {
    try {
      const clean = decodeEntities(latex).trim();
      if (!clean) return _match;
      return `<div class="math-block math-rendered">${katex.renderToString(clean, { displayMode: true, throwOnError: false, strict: false })}</div>`;
    } catch { return `<div class="math-error">${latex}</div>`; }
  });

  html = html.replace(/\\\(([^\\]{0,500}?)\\\)/g, (_match, latex) => {
    try {
      const clean = decodeEntities(latex).trim();
      if (!clean) return _match;
      return `<span class="math-inline math-rendered">${katex.renderToString(clean, { displayMode: false, throwOnError: false, strict: false })}</span>`;
    } catch { return `<span class="math-error">${latex}</span>`; }
  });

  // $$...$$ block (before single $)
  html = html.replace(/\$\$([\s\S]{0,2000}?)\$\$/g, (_match, latex) => {
    try {
      const clean = decodeEntities(latex).trim();
      if (!clean) return _match;
      return `<div class="math-block math-rendered">${katex.renderToString(clean, { displayMode: true, throwOnError: false, strict: false })}</div>`;
    } catch { return `<div class="math-error">${latex}</div>`; }
  });

  // $...$ inline — only match if not already inside a rendered span
  html = html.replace(/\$([^\$\n\r]{1,200})\$/g, (_match, latex) => {
    try {
      const clean = decodeEntities(latex).trim();
      if (!clean) return _match;
      return `<span class="math-inline math-rendered">${katex.renderToString(clean, { displayMode: false, throwOnError: false, strict: false })}</span>`;
    } catch { return `<span class="math-error">${latex}</span>`; }
  });

  return html;
}

export default function ContentRenderer({ content, className = '' }: ContentRendererProps) {
  const divRef = useRef<HTMLDivElement>(null);
  const styleElRef = useRef<HTMLStyleElement | null>(null);
  const renderedForRef = useRef<string | null>(null);

  // Mermaid loaded dynamically to avoid SSR issues
  const processMermaid = useCallback(async (container: HTMLDivElement) => {
    const mermaidBlocks = container.querySelectorAll<HTMLElement>('code.language-mermaid');
    if (mermaidBlocks.length === 0) return;

    const mermaid = (await import('mermaid')).default;
    mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'loose' });

    const promises = Array.from(mermaidBlocks).map(async (block, index) => {
      try {
        const code = block.textContent ?? '';
        const id = `mermaid-cr-${index}-${Date.now()}`;
        const wrapper = document.createElement('div');
        wrapper.className = 'mermaid-diagram';
        block.closest('pre')?.replaceWith(wrapper) ?? block.replaceWith(wrapper);
        const { svg } = await mermaid.render(id, code);
        wrapper.innerHTML = svg;
      } catch (err) {
        console.error('Mermaid render error:', err);
      }
    });

    await Promise.allSettled(promises);
  }, []);

  useLayoutEffect(() => {
    if (!divRef.current) return;
    if (renderedForRef.current === content) return;
    renderedForRef.current = content;

    // 1. Strip full-document wrapper (html/head/body tags)
    const bodyContent = extractBodyContent(content);

    // 2. Pull out any embedded <style> blocks and inject them into the DOM
    //    (browsers silently discard <style> injected via innerHTML)
    const { css: embeddedCSS, html: contentWithoutStyles } = extractStyles(bodyContent);

    if (embeddedCSS.trim()) {
      // Reuse or create a dedicated <style> element scoped to this renderer
      if (!styleElRef.current) {
        const el = document.createElement('style');
        el.setAttribute('data-content-renderer-styles', 'true');
        document.head.appendChild(el);
        styleElRef.current = el;
      }
      styleElRef.current.textContent = embeddedCSS;
    } else if (styleElRef.current) {
      // Clear old styles if new content has none
      styleElRef.current.textContent = '';
    }

    // 3. Render math and set HTML
    divRef.current.innerHTML = renderMathInHtml(contentWithoutStyles);

    // Restore complete KaTeX HTML before processing standalone SVG nodes.
    restoreKaTeXMarkup(divRef.current);

    // 4a. Restore encoded SVG nodes (written by SvgExtension as data-svg-b64 attrs)
    divRef.current.querySelectorAll<HTMLElement>('[data-svg-b64],[data-svg-wrapper]').forEach((wrapper) => {
      // Skip if already contains a rendered SVG
      if (wrapper.querySelector('svg')) return;
      try {
        const b64 = wrapper.getAttribute('data-svg-b64');
        const legacy = wrapper.getAttribute('data-svg-content');
        let svgHTML = '';
        if (b64) {
          const bin = atob(b64);
          const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
          svgHTML = new TextDecoder().decode(bytes);
        } else if (legacy) {
          svgHTML = decodeURIComponent(legacy);
        }
        if (!svgHTML) return;
        wrapper.innerHTML = svgHTML;

        // Extract <style> from inside the SVG → HTML <style> element
        extractSvgStylesToHtml(wrapper);

        const svgEl = wrapper.querySelector('svg');
        if (svgEl) {
          svgEl.setAttribute('width', '100%');
          svgEl.removeAttribute('height');
          svgEl.style.maxWidth = '100%';
          svgEl.style.height   = 'auto';
          svgEl.style.display  = 'block';
          svgEl.style.overflow = 'visible';
          promoteSvgColors(svgEl);
        }
      } catch { /* ignore decode errors */ }
    });

    // 4b. Fix ALL inline SVGs — promote fill/stroke/color presentation attributes
    //     to inline styles so they win over cascaded prose CSS rules
    //     (e.g. `.prose p { color: #111827 !important }` bleeds into SVG <text>).
    divRef.current.querySelectorAll<SVGSVGElement>('svg').forEach((svgEl) => {
      if (svgEl.closest('.katex, .katex-display')) return;

      // Make sure the SVG scales responsively
      if (!svgEl.hasAttribute('viewBox') && svgEl.getAttribute('width') && svgEl.getAttribute('height')) {
        const w = svgEl.getAttribute('width')!;
        const h = svgEl.getAttribute('height')!;
        svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
      }
      svgEl.style.maxWidth  = '100%';
      svgEl.style.height    = 'auto';
      svgEl.style.display   = 'block';
      svgEl.style.overflow  = 'visible';

      // Extract <style> from inside this SVG → HTML <style> element
      const parent = svgEl.parentElement;
      if (parent) extractSvgStylesToHtml(parent);

      promoteSvgColors(svgEl);
    });

    // 4c. Render annotated images (bounding box overlays)
    renderAnnotatedImages(divRef.current);

    // 4. Handle Mermaid asynchronously
    const container = divRef.current;
    if (container.querySelector('code.language-mermaid')) {
      if ('requestIdleCallback' in window) {
        requestIdleCallback(() => processMermaid(container), { timeout: 1500 });
      } else {
        setTimeout(() => processMermaid(container), 100);
      }
    }
  }, [content, processMermaid]);

  // Clean up injected style element on unmount
  useLayoutEffect(() => {
    return () => {
      if (styleElRef.current) {
        styleElRef.current.remove();
        styleElRef.current = null;
      }
    };
  }, []);

  return (
    <>
      <div
        ref={divRef}
        className={`prose prose-lg max-w-none ${className}`}
        data-content-renderer
        style={{
          '--tw-prose-body': '#1f2937',
          '--tw-prose-headings': '#111827',
        } as React.CSSProperties}
      />

      <style jsx global>{`
        /* ── Base prose ──────────────────────────────────────────────────── */
        .prose[data-content-renderer] { will-change: auto; contain: layout style; }

        .prose[data-content-renderer] h1,
        .prose[data-content-renderer] h1 * {
          background: linear-gradient(135deg, #1f2937 0%, #7c3aed 50%, #ec4899 100%) !important;
          -webkit-background-clip: text !important;
          -webkit-text-fill-color: transparent !important;
          background-clip: text !important;
          font-weight: 800 !important;
        }
        .prose[data-content-renderer] h1 .katex,
        .prose[data-content-renderer] h1 .katex * {
          background: none !important;
          -webkit-background-clip: unset !important;
          background-clip: unset !important;
          -webkit-text-fill-color: #111827 !important;
          color: #111827 !important;
        }
        .prose[data-content-renderer] h2 {
          background: linear-gradient(135deg, #059669 0%, #0891b2 50%, #7c3aed 100%) !important;
          -webkit-background-clip: text !important;
          -webkit-text-fill-color: transparent !important;
          background-clip: text !important;
          font-weight: 700 !important;
          border-bottom: 2px solid #e5e7eb;
          padding-bottom: 0.3em;
        }
        .prose[data-content-renderer] h3 {
          background: linear-gradient(135deg, #dc2626 0%, #ea580c 50%, #d97706 100%) !important;
          -webkit-background-clip: text !important;
          -webkit-text-fill-color: transparent !important;
          background-clip: text !important;
          font-weight: 700 !important;
        }
        .prose[data-content-renderer] h4 { color: #4338ca !important; -webkit-text-fill-color: #4338ca !important; font-weight: 600 !important; }
        .prose[data-content-renderer] h5 { color: #0369a1 !important; -webkit-text-fill-color: #0369a1 !important; }
        .prose[data-content-renderer] p  { color: #111827 !important; }
        .prose[data-content-renderer] li { color: #111827 !important; }
        .prose[data-content-renderer] blockquote {
          border-left: 4px solid #7c3aed !important;
          background: linear-gradient(90deg, #faf5ff 0%, #ffffff 100%) !important;
          border-radius: 0 8px 8px 0 !important;
          padding: 0.75em 1.25em !important;
          font-style: italic !important;
          color: #4c1d95 !important;
        }
        .prose[data-content-renderer] blockquote p { color: #4c1d95 !important; }
        .prose[data-content-renderer] hr {
          border: none !important;
          height: 2px !important;
          background: linear-gradient(90deg, #7c3aed, #ec4899, #f59e0b) !important;
          border-radius: 2px !important;
        }
        .prose[data-content-renderer] ul { list-style: disc !important; padding-left: 1.75em !important; }
        .prose[data-content-renderer] ol { list-style: decimal !important; padding-left: 1.75em !important; }
        .prose[data-content-renderer] ul li,
        .prose[data-content-renderer] ol li {
          position: relative;
          padding-left: 0.25em;
          margin-bottom: 0.35em;
          display: list-item !important;
        }
        .prose[data-content-renderer] ul li::marker { color: #7c3aed; font-size: 1em; }
        .prose[data-content-renderer] ol li::marker { color: #0284c7; font-weight: 700; }
        .prose[data-content-renderer] th {
          background: linear-gradient(135deg, #eff6ff, #e0f2fe) !important;
          color: #1e40af !important;
          -webkit-text-fill-color: #1e40af !important;
          font-weight: 700 !important;
        }
        .prose[data-content-renderer] tr:nth-child(even) td { background: #f8fafc !important; }

        /* ── Math ────────────────────────────────────────────────────────── */
        .math-inline { display: inline-block; margin: 0; }
        .math-block  { margin: 0.5em 0; overflow-x: auto; text-align: center; }
        .math-block .katex-display { margin: 0; }
        .katex { color: #111827 !important; }
        .katex .mord, .katex .mop, .katex .mrel,
        .katex .mbin, .katex .mpunct { color: #111827 !important; }
        .math-error {
          color: #dc2626; background: #fef2f2;
          padding: 0.5em; border-radius: 0.25em; font-size: 0.875em;
        }

        /* ── Mermaid diagrams ────────────────────────────────────────────── */
        .mermaid-diagram {
          margin: 1.5em 0;
          display: flex;
          justify-content: center;
          background: #f9fafb;
          padding: 1em;
          border-radius: 0.5em;
          border: 1px solid #e5e7eb;
        }
        .mermaid-diagram svg { max-width: 100%; height: auto; }

        /* ── Code ────────────────────────────────────────────────────────── */
        pre {
          position: relative;
          background: #1e1e2e; color: #cdd6f4;
          font-family: 'JetBrains Mono','Fira Code','Cascadia Code','Courier New',monospace;
          font-size: 0.875em; line-height: 1.7;
          padding: 1.25em 1.5em; border-radius: 10px;
          overflow-x: auto; margin: 1.5em 0;
          border: 1px solid #313244;
          box-shadow: 0 4px 20px rgba(0,0,0,0.3);
        }
        pre::before {
          content: attr(data-language);
          position: absolute; top: 0.5em; right: 0.75em;
          font-size: 0.7rem; font-family: -apple-system, sans-serif;
          font-weight: 600; letter-spacing: 0.06em;
          text-transform: uppercase; opacity: 0.45; color: inherit;
        }
        pre code { background: none; padding: 0; font-size: inherit; line-height: inherit; }
        code:not(pre code) {
          background: linear-gradient(135deg,#fef3c7,#fde68a);
          color: #92400e; -webkit-text-fill-color: #92400e;
          padding: 0.15em 0.4em; border-radius: 4px; font-size: 0.875em; font-weight: 600;
        }
        /* Themes */
        pre.theme-dracula   { background:#282a36; border-color:#44475a; color:#f8f8f2; }
        pre.theme-monokai   { background:#272822; border-color:#3e3d32; color:#f8f8f2; }
        pre.theme-github    { background:#f6f8fa; border-color:#d0d7de; color:#24292f; box-shadow:0 2px 8px rgba(0,0,0,0.08); }
        pre.theme-ocean     { background:#0d1117; border-color:#388bfd; color:#e6edf3; border-left-width:4px; }
        pre.theme-solarized { background:#002b36; border-color:#2aa198; color:#839496; border-left-width:4px; }
        /* Syntax tokens — default (Catppuccin) */
        .hljs-comment,.hljs-quote        { color:#6c7086; font-style:italic; }
        .hljs-keyword,.hljs-selector-tag,.hljs-built_in { color:#cba6f7; font-weight:600; }
        .hljs-string,.hljs-template-string { color:#a6e3a1; }
        .hljs-number,.hljs-literal       { color:#fab387; }
        .hljs-function,.hljs-title       { color:#89dceb; font-weight:600; }
        .hljs-variable,.hljs-name        { color:#cdd6f4; }
        .hljs-type,.hljs-class           { color:#f9e2af; font-weight:600; }
        .hljs-attr,.hljs-attribute       { color:#89b4fa; }
        .hljs-tag                        { color:#f38ba8; }
        .hljs-symbol,.hljs-bullet        { color:#f5c2e7; }
        .hljs-operator,.hljs-punctuation { color:#94e2d5; }
        .hljs-deletion  { color:#f38ba8; background:rgba(243,139,168,0.15); }
        .hljs-addition  { color:#a6e3a1; background:rgba(166,227,161,0.15); }
        .hljs-regexp    { color:#f5c2e7; }
        .hljs-link      { color:#89b4fa; text-decoration:underline; }
        .hljs-section   { color:#cba6f7; font-weight:700; }
        /* Dracula token overrides */
        pre.theme-dracula .hljs-keyword { color:#ff79c6; }
        pre.theme-dracula .hljs-string  { color:#f1fa8c; }
        pre.theme-dracula .hljs-function{ color:#50fa7b; }
        pre.theme-dracula .hljs-number  { color:#bd93f9; }
        pre.theme-dracula .hljs-comment { color:#6272a4; }
        pre.theme-dracula .hljs-type    { color:#8be9fd; }
        /* Monokai token overrides */
        pre.theme-monokai .hljs-keyword { color:#f92672; }
        pre.theme-monokai .hljs-string  { color:#e6db74; }
        pre.theme-monokai .hljs-function{ color:#a6e22e; }
        pre.theme-monokai .hljs-number  { color:#ae81ff; }
        pre.theme-monokai .hljs-comment { color:#75715e; }
        /* GitHub Light token overrides */
        pre.theme-github .hljs-keyword  { color:#cf222e; }
        pre.theme-github .hljs-string   { color:#0a3069; }
        pre.theme-github .hljs-function { color:#8250df; }
        pre.theme-github .hljs-number   { color:#0550ae; }
        pre.theme-github .hljs-comment  { color:#6e7781; }
        pre.theme-github .hljs-type     { color:#953800; }
        pre.theme-github .hljs-attr     { color:#116329; }
        /* Ocean token overrides */
        pre.theme-ocean .hljs-keyword   { color:#388bfd; }
        pre.theme-ocean .hljs-string    { color:#56d364; }
        pre.theme-ocean .hljs-function  { color:#d2a8ff; }
        pre.theme-ocean .hljs-number    { color:#f78166; }
        pre.theme-ocean .hljs-comment   { color:#8b949e; }

        /* ── Tables ──────────────────────────────────────────────────────── */
        table { border-collapse: collapse; width: 100%; margin: 1.5em 0; }
        table th, table td { border: 1px solid #d1d5db; padding: 0.75em; text-align: left; }
        table th { background-color: #f9fafb; font-weight: 600; }

        /* ── Images ──────────────────────────────────────────────────────── */
        img { max-width: 100%; height: auto; border-radius: 0.5em; margin: 1.5em 0; }

        /* ── Inline SVG safety ───────────────────────────────────────────── */
        [data-content-renderer] svg {
          display: block;
          max-width: 100%;
          height: auto;
          overflow: visible;
          /* Reset color so currentColor inside the SVG = black (SVG default),
             not the prose text color. JS (promoteSvgColors) then locks in
             all explicit fill/stroke values as inline styles. */
          color: black !important;
        }
        /* Headings with gradient clips must not cascade into SVG children */
        [data-content-renderer] h1 svg,
        [data-content-renderer] h2 svg,
        [data-content-renderer] h3 svg {
          background: none !important;
          -webkit-background-clip: unset !important;
          background-clip: unset !important;
          -webkit-text-fill-color: unset !important;
        }

        /* ── Figures & diagram boxes ─────────────────────────────────────── */
        figure {
          margin: 1.5em 0 !important;
          padding: 0 !important;
          display: block;
        }
        figure img, figure svg {
          display: block;
          max-width: 100%;
          height: auto;
          margin: 0 auto;
        }
        figcaption {
          text-align: center !important;
          font-style: italic !important;
          font-size: 0.875rem !important;
          color: #6b7280 !important;
          margin-top: 0.5em !important;
          line-height: 1.5 !important;
        }
        /* White bordered diagram container — matches the box in the image */
        .diagram-box, .figure-box, .diagram-container {
          background: #ffffff !important;
          border: 1px solid #e2e8f0 !important;
          border-radius: 10px !important;
          padding: 1.25em !important;
          margin: 1.5em 0 !important;
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
          justify-content: center !important;
          box-shadow: 0 2px 10px rgba(0,0,0,0.04) !important;
          overflow-x: auto;
        }
        .diagram-box svg, .figure-box svg, .diagram-container svg,
        .diagram-box img, .figure-box img, .diagram-container img {
          display: block;
          max-width: 100%;
          height: auto;
        }
        /* Caption below diagrams */
        .diagram-caption-text, .diagram-caption {
          font-size: 0.875rem !important;
          color: #64748b !important;
          margin-top: 0.75em !important;
          text-align: center !important;
          font-style: italic !important;
          line-height: 1.5 !important;
        }
        /* Scrollable equation / formula box */
        .equation-box, .formula-box, .math-box, .formula-block {
          background: #eff6ff !important;
          border: 1px solid #bfdbfe !important;
          border-radius: 8px !important;
          padding: 0.9em 1.2em !important;
          margin: 1.25em 0 !important;
          overflow-x: auto !important;
          text-align: center !important;
        }
        .equation-box .katex-display,
        .formula-box .katex-display,
        .math-box .katex-display,
        .formula-block .katex-display { margin: 0 !important; }
        /* Derivation / worked-example step box */
        .derivation-box, .derivation-step {
          background: #f8fafc !important;
          border: 1px solid #cbd5e1 !important;
          border-radius: 8px !important;
          padding: 1.2em 1.4em !important;
          margin: 1.25em 0 !important;
        }
        .derivation-box p, .derivation-step p,
        .derivation-box li, .derivation-step li { color: #334155 !important; }
        /* Concept box (maps from external .concept-box class) */
        .concept-box {
          background: #f0f9ff !important;
          border-left: 4px solid #0284c7 !important;
          padding: 1.1em 1.35em !important;
          margin: 1.5em 0 !important;
          border-radius: 0 8px 8px 0 !important;
        }
        .concept-box p, .concept-box li { color: #0c4a6e !important; }

        /* ── Callout boxes ───────────────────────────────────────────────── */
        /* Use !important throughout to beat Tailwind Prose's element-level overrides */
        .callout-box {
          border-radius: 8px !important;
          padding: 14px 18px !important;
          margin: 16px 0 !important;
          border-left-width: 4px !important;
          border-left-style: solid !important;
        }
        /* Beat .prose p { color: ... !important } for all children */
        .callout-box,
        .callout-box p,
        .callout-box li,
        .callout-box div,
        .callout-box span { color: inherit !important; }
        .callout-title {
          font-weight: 700 !important;
          font-size: 0.875rem !important;
          margin-bottom: 6px !important;
          margin-top: 0 !important;
        }
        .callout-body { font-size: 0.9375rem !important; line-height: 1.65 !important; }

        .callout-info  { background: #eff6ff !important; border-left-color: #3b82f6 !important; color: #1e3a5f !important; }
        .callout-info  .callout-title { color: #1d4ed8 !important; }
        .callout-note  { background: #faf5ff !important; border-left-color: #8b5cf6 !important; color: #3b1f6e !important; }
        .callout-note  .callout-title { color: #7c3aed !important; }
        .callout-warning { background: #fffbeb !important; border-left-color: #f59e0b !important; color: #5c3d00 !important; }
        .callout-warning .callout-title { color: #d97706 !important; }
        .callout-tip   { background: #f0fdfa !important; border-left-color: #14b8a6 !important; color: #134e4a !important; }
        .callout-tip   .callout-title { color: #0d9488 !important; }
        .callout-danger { background: #fff1f2 !important; border-left-color: #ef4444 !important; color: #4c0519 !important; }
        .callout-danger .callout-title { color: #dc2626 !important; }
        .callout-success { background: #f0fdf4 !important; border-left-color: #22c55e !important; color: #14532d !important; }
        .callout-success .callout-title { color: #16a34a !important; }
        .callout-definition { background: #eef2ff !important; border-left-color: #6366f1 !important; color: #1e1b4b !important; }
        .callout-definition .callout-title { color: #4338ca !important; }
        .callout-example { background: #fff7ed !important; border-left-color: #f97316 !important; color: #431407 !important; }
        .callout-example .callout-title { color: #ea580c !important; }

        /* ── Decorative style blocks ─────────────────────────────────────── */
        .style-block { margin: 1.25em 0 !important; padding: 1em 1.25em !important; border-radius: 8px !important; }
        .style-block,
        .style-block p,
        .style-block li { color: inherit !important; }
        .dotted-blue   { border: 2.5px dotted #3b82f6 !important; background: #eff6ff !important; color: #1e40af !important; }
        .dotted-purple { border: 2.5px dotted #8b5cf6 !important; background: #faf5ff !important; color: #4c1d95 !important; }
        .dotted-green  { border: 2.5px dotted #22c55e !important; background: #f0fdf4 !important; color: #14532d !important; }
        .dashed-amber  { border: 2.5px dashed #f59e0b !important; background: #fffbeb !important; color: #78350f !important; }
        .dashed-red    { border: 2.5px dashed #ef4444 !important; background: #fff1f2 !important; color: #7f1d1d !important; }
        .gradient-ocean  { background: linear-gradient(135deg,#e0f2fe,#dbeafe,#ede9fe) !important; border-left: 4px solid #0284c7 !important; color: #0c4a6e !important; }
        .gradient-sunset { background: linear-gradient(135deg,#fff7ed,#fef3c7,#ffe4e6) !important; border-left: 4px solid #f97316 !important; color: #7c2d12 !important; }
        .gradient-forest { background: linear-gradient(135deg,#f0fdf4,#ecfdf5,#e0f2fe) !important; border-left: 4px solid #059669 !important; color: #064e3b !important; }
        .pull-quote {
          border-left: 5px solid #7c3aed !important;
          border-right: 5px solid #7c3aed !important;
          background: linear-gradient(90deg,#faf5ff,#ffffff,#faf5ff) !important;
          text-align: center !important;
          font-size: 1.1em !important;
          font-style: italic !important;
          color: #4c1d95 !important;
          padding: 1.25em 2em !important;
        }
        .highlight-band { background: linear-gradient(90deg,#fef08a,#fde68a) !important; border: 1px solid #fcd34d !important; color: #78350f !important; }
        .card-shadow    { background: #ffffff !important; border: 1px solid #e2e8f0 !important; border-radius: 12px !important; box-shadow: 0 4px 16px rgba(0,0,0,0.10) !important; color: #1e293b !important; }
        .mono-block     { background: #0f172a !important; border-radius: 8px !important; color: #e2e8f0 !important; font-family: 'JetBrains Mono','Fira Code',monospace !important; font-size: 0.9em !important; }
        .mono-block p   { color: #e2e8f0 !important; }

        /* ── Semantic / educational styles ──────────────────────────────── */
        .parchment {
          background: linear-gradient(135deg,#fdf6e3,#f5e6c8,#ede0b8) !important;
          border: 1px solid #c9a96e !important; border-radius: 4px !important;
          color: #3b2a1a !important; font-family: 'Georgia','Times New Roman',serif !important;
          padding: 1.4em 1.8em !important;
          box-shadow: inset 0 0 40px rgba(139,100,20,0.08),2px 2px 8px rgba(0,0,0,0.12) !important;
          line-height: 1.8 !important; letter-spacing: 0.01em !important;
        }
        .parchment p { color: #3b2a1a !important; }
        .sticky-note {
          background: linear-gradient(160deg,#fef9c3 60%,#fde68a 100%) !important;
          border-top: 3px solid #f59e0b !important; border-radius: 2px 8px 8px 8px !important;
          color: #1c1917 !important; padding: 1.5em 1.4em 1.4em !important;
          box-shadow: 3px 4px 12px rgba(0,0,0,0.15) !important;
          font-family: 'Georgia',serif !important; line-height: 1.75 !important;
        }
        .sticky-note p { color: #1c1917 !important; }
        .key-formula {
          background: linear-gradient(135deg,#1e1b4b,#312e81) !important;
          border: 2px solid #6366f1 !important; border-radius: 10px !important;
          color: #e0e7ff !important; padding: 1.25em 1.75em !important;
          text-align: center !important; font-size: 1.05em !important;
          box-shadow: 0 0 20px rgba(99,102,241,0.25),0 4px 16px rgba(0,0,0,0.3) !important;
          line-height: 1.8 !important;
        }
        .key-formula p { color: #e0e7ff !important; }
        .chalkboard {
          background: linear-gradient(160deg,#1a3a2a,#1f4433,#1a3a2a) !important;
          border: 3px solid #2d5a3d !important; border-radius: 6px !important;
          color: #f0ede8 !important; padding: 1.4em 1.8em !important;
          box-shadow: inset 0 0 60px rgba(0,0,0,0.3),0 4px 16px rgba(0,0,0,0.25) !important;
          font-family: 'Georgia',serif !important; line-height: 1.8 !important;
          text-shadow: 0 0 8px rgba(255,255,255,0.15) !important;
        }
        .chalkboard p { color: #f0ede8 !important; }
        .neon-glow {
          background: #0d0d1a !important; border: 1.5px solid #a855f7 !important;
          border-radius: 8px !important; color: #e9d5ff !important;
          padding: 1.2em 1.5em !important;
          box-shadow: 0 0 12px rgba(168,85,247,0.4),0 0 30px rgba(168,85,247,0.15) !important;
          line-height: 1.75 !important;
        }
        .neon-glow p { color: #e9d5ff !important; }
        .ribbon-left {
          background: #ffffff !important; border: 1px solid #e2e8f0 !important;
          border-left: 8px solid #7c3aed !important; border-radius: 0 10px 10px 0 !important;
          padding: 1.1em 1.4em !important;
          box-shadow: -4px 0 0 #a78bfa,2px 4px 12px rgba(0,0,0,0.06) !important;
          color: #1e1b4b !important; line-height: 1.75 !important;
        }
        .ribbon-left p { color: #1e1b4b !important; }
        .timeline-item {
          background: #f0f9ff !important; border-left: 3px solid #0284c7 !important;
          border-radius: 0 8px 8px 0 !important; color: #0c4a6e !important;
          padding: 1em 1.25em 1em 1.75em !important; position: relative !important;
        }
        .timeline-item p { color: #0c4a6e !important; }
        .newspaper {
          background: #fffef7 !important; border: 1px solid #d4c5a0 !important;
          border-top: 4px double #8b7355 !important; border-radius: 4px !important;
          padding: 1.2em 1.5em !important; column-count: 2 !important;
          column-gap: 2em !important; column-rule: 1px solid #d4c5a0 !important;
          font-family: 'Georgia',serif !important; font-size: 0.93em !important;
          color: #2c2416 !important; line-height: 1.7 !important;
        }
        .newspaper p { color: #2c2416 !important; }
        .stamp-important {
          background: linear-gradient(135deg,#fff1f2,#ffe4e6) !important;
          border: 2.5px solid #ef4444 !important; border-radius: 8px !important;
          color: #7f1d1d !important; padding: 1.1em 1.4em 1.1em 4.5em !important;
          position: relative !important;
          box-shadow: 0 4px 16px rgba(239,68,68,0.1) !important; line-height: 1.75 !important;
        }
        .stamp-important p { color: #7f1d1d !important; }

        /* ── Mobile ──────────────────────────────────────────────────────── */
        @media (max-width: 768px) {
          .prose[data-content-renderer] { font-size: 0.9rem; }
          .math-block { font-size: 0.9em; }
          .mermaid-diagram { padding: 0.5em; margin: 1em 0; }
          .callout-box { padding: 12px 14px; margin: 12px 0; }
          .callout-body { font-size: 0.875rem; }
        }
      `}</style>
    </>
  );
}

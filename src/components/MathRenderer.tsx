'use client';

// src/components/MathRenderer.tsx

import { useLayoutEffect, useRef } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

interface MathRendererProps {
  content: string;
  className?: string;
}

/**
 * Strip <html>, <head>, <body> wrappers so only the body content remains.
 * Keeps everything inside <body>...</body> if present, otherwise returns as-is.
 */
function extractBodyContent(html: string): string {
  let content = html
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<html[^>]*>/gi, '')
    .replace(/<\/html>/gi, '');
  content = content.replace(/<head[\s\S]*?<\/head>/gi, '');
  const bodyMatch = content.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) return bodyMatch[1];
  return content;
}

/**
 * Pull <style>...</style> blocks out of an HTML string.
 * Returns the combined CSS and the HTML with <style> tags removed.
 * (Browsers silently discard <style> injected via innerHTML, so we
 * must inject them into <head> ourselves.)
 */
function extractStyles(html: string): { css: string; html: string } {
  const styleBlocks: string[] = [];
  const stripped = html.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_m, css) => {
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
 * Render all math in an HTML string and return the result.
 * Pure string → string; never reads from the DOM.
 */
function renderMathInHtml(rawContent: string): string {
  let html = rawContent.replace(/\\\\/g, '\\');

  // ── 1. TipTap data-type format ────────────────────────────────────────────
  html = html.replace(
    /<div[^>]*data-type="math-display"[^>]*data-content="([^"]{1,1000})"[^>]*>[\s\S]*?<\/div>/g,
    (_match, rawLatex) => {
      try {
        const latex = rawLatex.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
        if (!latex) return _match;
        return `<div class="katex-display-block">${katex.renderToString(latex, { displayMode: true, throwOnError: false, strict: false, maxSize: 10, maxExpand: 100 })}</div>`;
      } catch { return `<div class="math-error">${rawLatex}</div>`; }
    },
  );

  html = html.replace(
    /<span[^>]*data-type="math-inline"[^>]*data-content="([^"]{1,200})"[^>]*>[\s\S]*?<\/span>/g,
    (_match, rawLatex) => {
      try {
        const latex = rawLatex.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
        if (!latex) return _match;
        return `<span class="katex-inline">${katex.renderToString(latex, { displayMode: false, throwOnError: false, strict: false, maxSize: 10, maxExpand: 100 })}</span>`;
      } catch { return `<span class="math-error">${rawLatex}</span>`; }
    },
  );

  // ── 2. Legacy class format ────────────────────────────────────────────────
  html = html.replace(/<div class="math-display">\$\$([\s\S]{1,1000}?)\$\$<\/div>/g, (_match, latex) => {
    try {
      const clean = latex.trim();
      if (!clean) return _match;
      return `<div class="katex-display-block">${katex.renderToString(clean, { displayMode: true, throwOnError: false, strict: false, maxSize: 10, maxExpand: 100 })}</div>`;
    } catch { return `<div class="math-error">${latex}</div>`; }
  });

  html = html.replace(/<span class="math-inline">\$([^\$]{1,200})\$<\/span>/g, (_match, latex) => {
    try {
      const clean = latex.trim();
      if (!clean) return _match;
      return `<span class="katex-inline">${katex.renderToString(clean, { displayMode: false, throwOnError: false, strict: false, maxSize: 10, maxExpand: 100 })}</span>`;
    } catch { return `<span class="math-error">${latex}</span>`; }
  });

  // ── 3. Delimiter formats ──────────────────────────────────────────────────
  // Always process all delimiter formats — same reasoning as ContentRenderer.
  // TipTap data-type nodes are already consumed above; delimiter patterns
  // won't re-match rendered KaTeX output (which contains no $ or \[ sequences).
  const decodeEntities = (s: string) =>
    s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

  html = html.replace(/\\\[([\s\S]{0,1000}?)\\\]/g, (_match, latex) => {
    try {
      const clean = decodeEntities(latex).trim();
      if (!clean) return _match;
      return `<div class="katex-display-block">${katex.renderToString(clean, { displayMode: true, throwOnError: false, strict: false, maxSize: 10, maxExpand: 100 })}</div>`;
    } catch { return `<div class="math-error">${latex}</div>`; }
  });

  html = html.replace(/\\\(([^\\]{0,200}?)\\\)/g, (_match, latex) => {
    try {
      const clean = decodeEntities(latex).trim();
      if (!clean) return _match;
      return `<span class="katex-inline">${katex.renderToString(clean, { displayMode: false, throwOnError: false, strict: false, maxSize: 10, maxExpand: 100 })}</span>`;
    } catch { return `<span class="math-error">${latex}</span>`; }
  });

  html = html.replace(/\$\$([\s\S]{0,1000}?)\$\$/g, (_match, latex) => {
    try {
      const clean = decodeEntities(latex).trim();
      if (!clean) return _match;
      return `<div class="katex-display-block">${katex.renderToString(clean, { displayMode: true, throwOnError: false, strict: false, maxSize: 10, maxExpand: 100 })}</div>`;
    } catch { return `<div class="math-error">${latex}</div>`; }
  });

  html = html.replace(/\$([^\$\n\r]{1,200})\$/g, (_match, latex) => {
    try {
      const clean = decodeEntities(latex).trim();
      if (!clean) return _match;
      return `<span class="katex-inline">${katex.renderToString(clean, { displayMode: false, throwOnError: false, strict: false, maxSize: 10, maxExpand: 100 })}</span>`;
    } catch { return `<span class="math-error">${latex}</span>`; }
  });

  return html;
}

export default function MathRenderer({ content, className = '' }: MathRendererProps) {
  const containerRef   = useRef<HTMLDivElement>(null);
  const renderedForRef = useRef<string | null>(null);
  const styleElRef     = useRef<HTMLStyleElement | null>(null);

  useLayoutEffect(() => {
    if (!containerRef.current) return;
    if (renderedForRef.current === content) return;
    renderedForRef.current = content;

    // 1. Strip full-document wrappers (html/head/body) from pasted HTML
    const bodyContent = extractBodyContent(content);

    // 2. Pull embedded <style> blocks out and inject into <head>
    //    (innerHTML silently drops <style> tags otherwise)
    const { css: embeddedCSS, html: contentWithoutStyles } = extractStyles(bodyContent);
    if (embeddedCSS.trim()) {
      if (!styleElRef.current) {
        const el = document.createElement('style');
        el.setAttribute('data-math-renderer-styles', 'true');
        document.head.appendChild(el);
        styleElRef.current = el;
      }
      styleElRef.current.textContent = embeddedCSS;
    } else if (styleElRef.current) {
      styleElRef.current.textContent = '';
    }

    // 3. Render math and set HTML
    containerRef.current.innerHTML = renderMathInHtml(contentWithoutStyles);

    // Restore complete KaTeX HTML before processing standalone SVG nodes.
    restoreKaTeXMarkup(containerRef.current);

    // 4. Restore encoded SVG nodes (written by SvgExtension as data-svg-b64 attrs)
    containerRef.current.querySelectorAll<HTMLElement>('[data-svg-b64],[data-svg-wrapper]').forEach((wrapper) => {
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
        const svgEl = wrapper.querySelector('svg');
        if (svgEl) {
          svgEl.setAttribute('width', '100%');
          svgEl.removeAttribute('height');
          svgEl.style.maxWidth = '100%';
          svgEl.style.height   = 'auto';
          svgEl.style.display  = 'block';
          svgEl.style.overflow = 'visible';
        }
      } catch { /* ignore decode errors */ }
    });
  }, [content]);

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
        ref={containerRef}
        data-math-rendered
        className={`prose prose-lg max-w-none text-gray-900 ${className}`}
      />
      <style jsx global>{`
        /* ── Math ────────────────────────────────────────────────────────── */
        .katex-display-block { margin: 0.5em 0; overflow-x: auto; overflow-y: hidden; text-align: center; }
        .katex-inline { display: inline-block; margin: 0; }
        .katex { color: #111827 !important; }
        .katex .mord, .katex .mop, .katex .mrel, .katex .mbin, .katex .mpunct { color: #111827 !important; }
        .math-error { color: #dc2626; background: #fef2f2; padding: 0.5em; border-radius: 0.25em; font-size: 0.875em; border: 1px solid #fecaca; }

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
        .diagram-caption-text, .diagram-caption {
          font-size: 0.875rem !important;
          color: #64748b !important;
          margin-top: 0.75em !important;
          text-align: center !important;
          font-style: italic !important;
          line-height: 1.5 !important;
        }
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
        .derivation-box, .derivation-step {
          background: #f8fafc !important;
          border: 1px solid #cbd5e1 !important;
          border-radius: 8px !important;
          padding: 1.2em 1.4em !important;
          margin: 1.25em 0 !important;
        }
        .derivation-box p, .derivation-step p,
        .derivation-box li, .derivation-step li { color: #334155 !important; }
        .concept-box {
          background: #f0f9ff !important;
          border-left: 4px solid #0284c7 !important;
          padding: 1.1em 1.35em !important;
          margin: 1.5em 0 !important;
          border-radius: 0 8px 8px 0 !important;
        }
        .concept-box p, .concept-box li { color: #0c4a6e !important; }

        /* ── Inline SVG safety ───────────────────────────────────────────── */
        /* SVGs without explicit width/height collapse in overflow containers.
           These rules ensure they always render at a visible size. */
        [data-math-rendered] svg {
          display: block;
          max-width: 100%;
          height: auto;
          overflow: visible;
        }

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
        .parchment { background:linear-gradient(135deg,#fdf6e3,#f5e6c8,#ede0b8) !important; border:1px solid #c9a96e !important; border-radius:4px !important; color:#3b2a1a !important; font-family:'Georgia','Times New Roman',serif !important; padding:1.4em 1.8em !important; box-shadow:inset 0 0 40px rgba(139,100,20,0.08),2px 2px 8px rgba(0,0,0,0.12) !important; line-height:1.8 !important; }
        .parchment p { color:#3b2a1a !important; }
        .sticky-note { background:linear-gradient(160deg,#fef9c3 60%,#fde68a 100%) !important; border-top:3px solid #f59e0b !important; border-radius:2px 8px 8px 8px !important; color:#1c1917 !important; padding:1.5em 1.4em 1.4em !important; box-shadow:3px 4px 12px rgba(0,0,0,0.15) !important; font-family:'Georgia',serif !important; line-height:1.75 !important; }
        .sticky-note p { color:#1c1917 !important; }
        .key-formula { background:linear-gradient(135deg,#1e1b4b,#312e81) !important; border:2px solid #6366f1 !important; border-radius:10px !important; color:#e0e7ff !important; padding:1.25em 1.75em !important; text-align:center !important; font-size:1.05em !important; box-shadow:0 0 20px rgba(99,102,241,0.25),0 4px 16px rgba(0,0,0,0.3) !important; line-height:1.8 !important; }
        .key-formula p { color:#e0e7ff !important; }
        .chalkboard { background:linear-gradient(160deg,#1a3a2a,#1f4433,#1a3a2a) !important; border:3px solid #2d5a3d !important; border-radius:6px !important; color:#f0ede8 !important; padding:1.4em 1.8em !important; box-shadow:inset 0 0 60px rgba(0,0,0,0.3) !important; font-family:'Georgia',serif !important; line-height:1.8 !important; text-shadow:0 0 8px rgba(255,255,255,0.15) !important; }
        .chalkboard p { color:#f0ede8 !important; }
        .neon-glow { background:#0d0d1a !important; border:1.5px solid #a855f7 !important; border-radius:8px !important; color:#e9d5ff !important; padding:1.2em 1.5em !important; box-shadow:0 0 12px rgba(168,85,247,0.4),0 0 30px rgba(168,85,247,0.15) !important; line-height:1.75 !important; }
        .neon-glow p { color:#e9d5ff !important; }
        .ribbon-left { background:#ffffff !important; border:1px solid #e2e8f0 !important; border-left:8px solid #7c3aed !important; border-radius:0 10px 10px 0 !important; padding:1.1em 1.4em !important; box-shadow:-4px 0 0 #a78bfa,2px 4px 12px rgba(0,0,0,0.06) !important; color:#1e1b4b !important; line-height:1.75 !important; }
        .ribbon-left p { color:#1e1b4b !important; }
        .timeline-item { background:#f0f9ff !important; border-left:3px solid #0284c7 !important; border-radius:0 8px 8px 0 !important; color:#0c4a6e !important; padding:1em 1.25em 1em 1.75em !important; position:relative !important; }
        .timeline-item p { color:#0c4a6e !important; }
        .newspaper { background:#fffef7 !important; border:1px solid #d4c5a0 !important; border-top:4px double #8b7355 !important; border-radius:4px !important; padding:1.2em 1.5em !important; column-count:2 !important; column-gap:2em !important; column-rule:1px solid #d4c5a0 !important; font-family:'Georgia',serif !important; font-size:0.93em !important; color:#2c2416 !important; line-height:1.7 !important; }
        .newspaper p { color:#2c2416 !important; }
        .stamp-important { background:linear-gradient(135deg,#fff1f2,#ffe4e6) !important; border:2.5px solid #ef4444 !important; border-radius:8px !important; color:#7f1d1d !important; padding:1.1em 1.4em 1.1em 4.5em !important; position:relative !important; box-shadow:0 4px 16px rgba(239,68,68,0.1) !important; line-height:1.75 !important; }
        .stamp-important p { color:#7f1d1d !important; }

        /* ── Mobile ──────────────────────────────────────────────────────── */
        @media (max-width: 768px) {
          .katex-display-block { font-size: 0.9em; }
          .katex-inline { font-size: 0.9em; }
          .callout-box { padding: 12px 14px; margin: 12px 0; }
          .callout-body { font-size: 0.875rem; }
        }
      `}</style>
    </>
  );
}

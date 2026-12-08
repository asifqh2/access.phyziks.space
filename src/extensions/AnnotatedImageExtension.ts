import { Node, mergeAttributes } from '@tiptap/core';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface Annotation {
  id:    string;          // unique within the image
  x:     number;          // left edge as % of image width  (0-100)
  y:     number;          // top  edge as % of image height (0-100)
  w:     number;          // box width  as % of image width
  h:     number;          // box height as % of image height
  label: string;          // text label shown inside / next to the box
  color: string;          // hex border + label background color
}

// ─────────────────────────────────────────────────────────────────────────────
// Colour palette for new annotations (cycles automatically)
// ─────────────────────────────────────────────────────────────────────────────

const PALETTE = ['#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#6366f1','#a855f7','#ec4899'];

function nextColor(annotations: Annotation[]): string {
  return PALETTE[annotations.length % PALETTE.length];
}

function uid(): string {
  return Math.random().toString(36).slice(2, 9);
}

// ─────────────────────────────────────────────────────────────────────────────
// Node view builder
// ─────────────────────────────────────────────────────────────────────────────

function buildNodeView(
  node: { attrs: { src: string; alt: string; annotations: Annotation[] } },
  getPos: (() => number | undefined) | boolean,
  editor: { commands: { updateAttributes: (type: string, attrs: Record<string, unknown>) => boolean } },
) {
  // ── Outer container ───────────────────────────────────────────────────────
  const wrapper = document.createElement('div');
  wrapper.setAttribute('data-annotated-image', 'true');
  wrapper.style.cssText = [
    'position:relative',
    'display:inline-block',
    'max-width:100%',
    'margin:1.25em 0',
    'user-select:none',
    'line-height:0',   // removes inline-block gap
  ].join(';');

  // ── Image ─────────────────────────────────────────────────────────────────
  const img = document.createElement('img');
  img.src = node.attrs.src;
  img.alt = node.attrs.alt || '';
  img.style.cssText = 'display:block;max-width:100%;height:auto;border-radius:4px;';
  wrapper.appendChild(img);

  // ── Overlay container (sits on top of the image, same dimensions) ─────────
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
  wrapper.appendChild(overlay);

  // ── Toolbar (shown below image) ───────────────────────────────────────────
  const toolbar = document.createElement('div');
  toolbar.style.cssText = [
    'display:flex',
    'align-items:center',
    'gap:6px',
    'padding:4px 6px',
    'background:#f8fafc',
    'border:1px solid #e2e8f0',
    'border-top:none',
    'border-radius:0 0 6px 6px',
    'font-size:11px',
    'line-height:1.4',
    'pointer-events:all',
  ].join(';');

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.innerHTML = '＋ Add annotation';
  addBtn.style.cssText = btnCss('#6366f1');

  const hint = document.createElement('span');
  hint.style.cssText = 'color:#94a3b8;flex:1;';
  hint.textContent = 'Click image to place · drag boxes to reposition';

  toolbar.appendChild(addBtn);
  toolbar.appendChild(hint);
  wrapper.appendChild(toolbar);

  // ─────────────────────────────────────────────────────────────────────────
  // State
  // ─────────────────────────────────────────────────────────────────────────

  let annotations: Annotation[] = JSON.parse(JSON.stringify(node.attrs.annotations ?? []));
  let isAddMode  = false;      // true while user is drawing a new box
  let drawStart  = { x: 0, y: 0 };
  let drawBox: HTMLDivElement | null = null;

  // ─────────────────────────────────────────────────────────────────────────
  // Save helpers
  // ─────────────────────────────────────────────────────────────────────────

  function save() {
    if (typeof getPos !== 'function') return;
    const pos = getPos();
    if (pos === undefined) return;
    editor.commands.updateAttributes('annotatedImage', { annotations: JSON.parse(JSON.stringify(annotations)) });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Render all annotation boxes
  // ─────────────────────────────────────────────────────────────────────────

  function renderBoxes() {
    overlay.innerHTML = '';
    annotations.forEach((ann) => {
      const box = document.createElement('div');
      box.setAttribute('data-ann-id', ann.id);
      box.style.cssText = [
        'position:absolute',
        `left:${ann.x}%`,
        `top:${ann.y}%`,
        `width:${ann.w}%`,
        `height:${ann.h}%`,
        `border:2.5px solid ${ann.color}`,
        'border-radius:3px',
        'box-sizing:border-box',
        'pointer-events:all',
        'cursor:move',
      ].join(';');

      // Label chip
      const lbl = document.createElement('div');
      lbl.style.cssText = [
        'position:absolute',
        'top:-1px',
        'left:-1px',
        'transform:translateY(-100%)',
        `background:${ann.color}`,
        'color:#fff',
        'font-size:10px',
        'font-weight:700',
        'font-family:system-ui,sans-serif',
        'padding:1px 5px',
        'border-radius:3px 3px 3px 0',
        'white-space:nowrap',
        'line-height:1.6',
        'max-width:140px',
        'overflow:hidden',
        'text-overflow:ellipsis',
        'display:flex',
        'align-items:center',
        'gap:4px',
      ].join(';');

      lbl.textContent = ann.label || '(no label)';

      // Edit label button (pencil icon inside label)
      const editLbl = document.createElement('button');
      editLbl.type = 'button';
      editLbl.innerHTML = '✏';
      editLbl.style.cssText = 'background:none;border:none;cursor:pointer;color:#fff;font-size:9px;padding:0;line-height:1;opacity:0.8;';
      editLbl.title = 'Edit label';
      editLbl.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        const newLabel = window.prompt('Edit annotation label:', ann.label);
        if (newLabel !== null) {
          ann.label = newLabel;
          save();
          renderBoxes();
        }
      });
      lbl.appendChild(editLbl);

      // Delete button (×)
      const del = document.createElement('button');
      del.type = 'button';
      del.innerHTML = '×';
      del.title = 'Delete annotation';
      del.style.cssText = [
        'position:absolute',
        'top:-1px',
        'right:-1px',
        'transform:translateY(-100%)',
        'background:#1e293b',
        'color:#fff',
        'border:none',
        'border-radius:3px',
        'width:16px',
        'height:16px',
        'font-size:12px',
        'line-height:1',
        'cursor:pointer',
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'padding:0',
      ].join(';');
      del.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        annotations = annotations.filter((a) => a.id !== ann.id);
        save();
        renderBoxes();
      });

      box.appendChild(lbl);
      box.appendChild(del);

      // ── Drag to reposition ───────────────────────────────────────────────
      let dragStartX = 0, dragStartY = 0, origX = 0, origY = 0;

      box.addEventListener('mousedown', (e) => {
        if ((e.target as HTMLElement).tagName === 'BUTTON') return;
        e.preventDefault();
        e.stopPropagation();
        const rect = overlay.getBoundingClientRect();
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        origX = ann.x;
        origY = ann.y;

        const onMove = (ev: MouseEvent) => {
          const dx = ((ev.clientX - dragStartX) / rect.width)  * 100;
          const dy = ((ev.clientY - dragStartY) / rect.height) * 100;
          ann.x = Math.max(0, Math.min(100 - ann.w, origX + dx));
          ann.y = Math.max(0, Math.min(100 - ann.h, origY + dy));
          box.style.left = `${ann.x}%`;
          box.style.top  = `${ann.y}%`;
        };
        const onUp = () => {
          save();
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });

      overlay.appendChild(box);
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Drawing a new box by clicking on the image
  // ─────────────────────────────────────────────────────────────────────────

  img.addEventListener('mousedown', (e) => {
    if (!isAddMode) return;
    e.preventDefault();
    const rect = img.getBoundingClientRect();
    drawStart = {
      x: ((e.clientX - rect.left) / rect.width)  * 100,
      y: ((e.clientY - rect.top)  / rect.height) * 100,
    };

    drawBox = document.createElement('div');
    drawBox.style.cssText = [
      'position:absolute',
      `left:${drawStart.x}%`,
      `top:${drawStart.y}%`,
      'width:0',
      'height:0',
      'border:2.5px dashed #6366f1',
      'border-radius:3px',
      'box-sizing:border-box',
      'pointer-events:none',
    ].join(';');
    overlay.appendChild(drawBox);

    const onMove = (ev: MouseEvent) => {
      if (!drawBox) return;
      const x2 = ((ev.clientX - rect.left) / rect.width)  * 100;
      const y2 = ((ev.clientY - rect.top)  / rect.height) * 100;
      const lx = Math.min(drawStart.x, x2);
      const ly = Math.min(drawStart.y, y2);
      const lw = Math.abs(x2 - drawStart.x);
      const lh = Math.abs(y2 - drawStart.y);
      drawBox.style.left   = `${lx}%`;
      drawBox.style.top    = `${ly}%`;
      drawBox.style.width  = `${lw}%`;
      drawBox.style.height = `${lh}%`;
    };

    const onUp = (ev: MouseEvent) => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (!drawBox) return;

      const rect2 = img.getBoundingClientRect();
      const x2 = ((ev.clientX - rect2.left) / rect2.width)  * 100;
      const y2 = ((ev.clientY - rect2.top)  / rect2.height) * 100;
      const lx = Math.max(0, Math.min(drawStart.x, x2));
      const ly = Math.max(0, Math.min(drawStart.y, y2));
      const lw = Math.min(Math.abs(x2 - drawStart.x), 100 - lx);
      const lh = Math.min(Math.abs(y2 - drawStart.y), 100 - ly);

      drawBox.remove();
      drawBox = null;

      // Ignore tiny accidental clicks
      if (lw < 2 || lh < 2) { exitAddMode(); return; }

      const label = window.prompt('Label for this annotation (e.g. "Force F", "Region A"):') ?? '';
      const color = nextColor(annotations);
      annotations.push({ id: uid(), x: lx, y: ly, w: lw, h: lh, label, color });
      save();
      renderBoxes();
      exitAddMode();
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Add mode toggle
  // ─────────────────────────────────────────────────────────────────────────

  function enterAddMode() {
    isAddMode = true;
    img.style.cursor = 'crosshair';
    addBtn.innerHTML = '✕ Cancel';
    addBtn.style.cssText = btnCss('#ef4444');
    hint.textContent = 'Click & drag on the image to draw a bounding box';
  }

  function exitAddMode() {
    isAddMode = false;
    img.style.cursor = 'default';
    addBtn.innerHTML = '＋ Add annotation';
    addBtn.style.cssText = btnCss('#6366f1');
    hint.textContent = 'Click image to place · drag boxes to reposition';
  }

  addBtn.addEventListener('click', () => {
    if (isAddMode) exitAddMode(); else enterAddMode();
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Initial render
  // ─────────────────────────────────────────────────────────────────────────

  renderBoxes();

  return {
    dom: wrapper,
    update(updatedNode: { attrs: { src: string; alt: string; annotations: Annotation[] } }) {
      if (updatedNode.attrs.src !== node.attrs.src) {
        img.src = updatedNode.attrs.src;
      }
      annotations = JSON.parse(JSON.stringify(updatedNode.attrs.annotations ?? []));
      renderBoxes();
      return true;
    },
    destroy() { /* nothing to clean up */ },
  };
}

function btnCss(color: string) {
  return [
    `background:${color}`,
    'color:#fff',
    'border:none',
    'border-radius:4px',
    'padding:3px 8px',
    'font-size:11px',
    'font-weight:600',
    'cursor:pointer',
    'line-height:1.5',
  ].join(';');
}

// ─────────────────────────────────────────────────────────────────────────────
// TipTap Node Extension
// ─────────────────────────────────────────────────────────────────────────────

export const AnnotatedImageExtension = Node.create({
  name: 'annotatedImage',

  group: 'block',
  atom:  true,          // opaque leaf — annotations live in attrs, not children

  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-src') || (el as HTMLElement).getAttribute('src') || '',
        renderHTML: (attrs) => ({ 'data-src': attrs.src }),
      },
      alt: {
        default: '',
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-alt') || '',
        renderHTML: (attrs) => (attrs.alt ? { 'data-alt': attrs.alt } : {}),
      },
      annotations: {
        default: [] as Annotation[],
        parseHTML: (el) => {
          const raw = (el as HTMLElement).getAttribute('data-annotations');
          if (!raw) return [];
          try { return JSON.parse(raw) as Annotation[]; } catch { return []; }
        },
        renderHTML: (attrs) => ({
          'data-annotations': JSON.stringify(attrs.annotations ?? []),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-annotated-image]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-annotated-image': 'true',
        style: 'position:relative;display:inline-block;max-width:100%;margin:1.25em 0;line-height:0;',
      }),
    ];
  },

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addNodeView(): any {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return ({ node, getPos, editor }: any) => buildNodeView(node, getPos, editor);
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// HTML serialiser for ContentRenderer
//
// Called after divRef.current.innerHTML is set in ContentRenderer.
// Finds every div[data-annotated-image] and renders the image + overlays
// as pure HTML (no interactive UI, just visual output).
// ─────────────────────────────────────────────────────────────────────────────

export function renderAnnotatedImages(container: HTMLElement): void {
  container.querySelectorAll<HTMLElement>('div[data-annotated-image]').forEach((wrapper) => {
    // Skip if already rendered
    if (wrapper.querySelector('img')) return;

    const src         = wrapper.getAttribute('data-src') ?? '';
    const alt         = wrapper.getAttribute('data-alt') ?? '';
    const rawAnns     = wrapper.getAttribute('data-annotations') ?? '[]';
    let   annotations: Annotation[] = [];
    try { annotations = JSON.parse(rawAnns); } catch { /* ignore */ }

    if (!src) return;

    // Build output HTML
    wrapper.style.cssText = 'position:relative;display:inline-block;max-width:100%;line-height:0;';

    const img = document.createElement('img');
    img.src = src;
    img.alt = alt;
    img.style.cssText = 'display:block;max-width:100%;height:auto;border-radius:4px;';
    wrapper.appendChild(img);

    if (annotations.length === 0) return;

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;';

    annotations.forEach((ann) => {
      const box = document.createElement('div');
      box.style.cssText = [
        'position:absolute',
        `left:${ann.x}%`,
        `top:${ann.y}%`,
        `width:${ann.w}%`,
        `height:${ann.h}%`,
        `border:2.5px solid ${ann.color}`,
        'border-radius:3px',
        'box-sizing:border-box',
      ].join(';');

      if (ann.label) {
        const lbl = document.createElement('div');
        lbl.style.cssText = [
          'position:absolute',
          'top:-1px',
          'left:-1px',
          'transform:translateY(-100%)',
          `background:${ann.color}`,
          'color:#fff',
          'font-size:10px',
          'font-weight:700',
          'font-family:system-ui,sans-serif',
          'padding:1px 5px',
          'border-radius:3px 3px 3px 0',
          'white-space:nowrap',
          'line-height:1.6',
        ].join(';');
        lbl.textContent = ann.label;
        box.appendChild(lbl);
      }

      overlay.appendChild(box);
    });

    wrapper.appendChild(overlay);
  });
}

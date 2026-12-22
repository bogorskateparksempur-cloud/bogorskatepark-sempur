// Tiny CSS reader for the theme tests: rules with their @media context, declarations,
// var() resolution, colour parsing and WCAG 2.x contrast. No dependency, no build step.

export function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Index of the first character from `chars` at paren depth 0 and outside quotes, or -1. */
function scan(css, start, end, chars) {
  let depth = 0;
  let quote = null;
  for (let k = start; k < end; k += 1) {
    const ch = css[k];
    if (quote) {
      if (ch === quote && css[k - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (depth <= 0 && chars.includes(ch)) return k;
  }
  return -1;
}

function matchingBrace(css, open, end) {
  let depth = 1;
  let quote = null;
  for (let k = open + 1; k < end; k += 1) {
    const ch = css[k];
    if (quote) {
      if (ch === quote && css[k - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return k;
    }
  }
  return -1;
}

function parseDeclarations(body) {
  const decls = [];
  let from = 0;
  while (from < body.length) {
    const semi = scan(body, from, body.length, ';');
    const end = semi === -1 ? body.length : semi;
    const piece = body.slice(from, end).trim();
    from = end + 1;
    if (!piece) continue;
    const colon = piece.indexOf(':');
    if (colon === -1) continue;
    const prop = piece.slice(0, colon).trim().toLowerCase();
    let value = piece.slice(colon + 1).trim();
    const important = /!\s*important\s*$/i.test(value);
    value = value.replace(/\s*!\s*important\s*$/i, '');
    decls.push({ prop, value, important });
  }
  return decls;
}

/** Flat list of { selector, selectors, decls, media } for every style rule, at-rules flattened with their media chain. */
export function parseCss(source) {
  const css = stripComments(source);
  const rules = [];
  function walk(start, end, media) {
    let k = start;
    while (k < end) {
      while (k < end && /\s/.test(css[k])) k += 1;
      if (k >= end) break;
      const stop = scan(css, k, end, '{;}');
      if (stop === -1) break;
      const prelude = css.slice(k, stop).trim();
      if (css[stop] === ';' || css[stop] === '}') { k = stop + 1; continue; }
      const close = matchingBrace(css, stop, end);
      if (close === -1) break;
      const inner = [stop + 1, close];
      if (prelude.startsWith('@')) {
        const name = prelude.slice(1).split(/[\s({]/)[0].toLowerCase();
        if (name === 'media' || name === 'supports') {
          walk(inner[0], inner[1], media ? `${media} and ${prelude}` : prelude);
        } else if (name === 'keyframes' || name === '-webkit-keyframes') {
          // keyframe selectors (from/to/percentages) are not style rules we audit
        } else {
          rules.push({ selector: prelude, selectors: [prelude], decls: parseDeclarations(css.slice(inner[0], inner[1])), media: media || '' });
        }
      } else {
        const selectors = prelude.split(',').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
        rules.push({ selector: selectors.join(','), selectors, decls: parseDeclarations(css.slice(inner[0], inner[1])), media: media || '' });
      }
      k = close + 1;
    }
  }
  walk(0, css.length, '');
  return rules;
}

export const isPrint = (rule) => /\bprint\b/i.test(rule.media);

/** Custom properties declared on :root. */
export function rootTokens(rules) {
  const tokens = {};
  for (const rule of rules) {
    if (rule.selector !== ':root') continue;
    for (const d of rule.decls) if (d.prop.startsWith('--')) tokens[d.prop] = d.value;
  }
  return tokens;
}

/** Replace var(--x[, fallback]) with its value, recursively. Unknown tokens are returned in `missing`. */
export function resolveVars(value, tokens, missing = new Set(), depth = 0) {
  if (depth > 8) return value;
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)/g, (_m, name, fallback) => {
    if (name in tokens) return resolveVars(tokens[name], tokens, missing, depth + 1);
    if (fallback !== undefined) return fallback.trim();
    missing.add(name);
    return '';
  });
}

export const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\b(?:white|black)\b|rgba?\([^)]*\)/g;

export function parseColor(text) {
  const t = String(text).trim().toLowerCase();
  if (t === 'white') return { r: 255, g: 255, b: 255, a: 1 };
  if (t === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  if (t.startsWith('#')) {
    let x = t.slice(1);
    if (x.length === 3 || x.length === 4) x = x.split('').map((c) => c + c).join('');
    if (x.length !== 6 && x.length !== 8) return null;
    return { r: parseInt(x.slice(0, 2), 16), g: parseInt(x.slice(2, 4), 16), b: parseInt(x.slice(4, 6), 16), a: x.length === 8 ? parseInt(x.slice(6, 8), 16) / 255 : 1 };
  }
  const m = t.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/);
  if (m) return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4]) };
  return null;
}

/** Every colour literal in a (variable-resolved) value, in order. */
export function colorsIn(value) {
  return [...value.matchAll(COLOR_RE)].map((m) => ({ text: m[0], color: parseColor(m[0]) })).filter((c) => c.color);
}

const lin = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
export const luminance = ({ r, g, b }) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/** Composite a translucent colour over an opaque one. */
export function over(fg, bg) {
  const a = fg.a;
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

export function contrast(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const declOf = (rule, ...props) => rule.decls.find((d) => props.includes(d.prop));

/** Font size in px from font-size or the font shorthand (null when not a plain px size). */
export function fontSizePx(rule) {
  const size = declOf(rule, 'font-size');
  if (size) { const m = size.value.match(/^(\d*\.?\d+)px$/); return m ? Number(m[1]) : null; }
  const font = declOf(rule, 'font');
  if (font) { const m = font.value.match(/(?<![/\d.])(\d*\.?\d+)px(?![\w-])/); return m ? Number(m[1]) : null; }
  return null;
}

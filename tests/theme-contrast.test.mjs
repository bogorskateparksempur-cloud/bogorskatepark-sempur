// Static checks for the DARK PREMIUM BLACK theme (P3). They read the stylesheets as text, so they prove the
// palette and the rules are consistent; they do not replace looking at the running app (see docs/TEST_REPORT.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCss, isPrint, rootTokens, resolveVars, colorsIn, parseColor, luminance, over, contrast, declOf, fontSizePx } from './helpers/css.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const tokensCss = read('src/styles/tokens.css');
const appCss = read('src/styles/app.css');
const analyticsCss = read('src/styles/analytics.css');
const indexHtml = read('index.html');

const tokens = rootTokens(parseCss(tokensCss));
const tokenColor = (name) => {
  const value = resolveVars(`var(${name})`, tokens);
  const found = colorsIn(value)[0];
  assert.ok(found, `${name} resolves to a colour (got "${value}")`);
  return found.color;
};

const TEXT_TOKENS = ['--ink', '--ink-2', '--muted', '--faint', '--green-text', '--sand-text', '--red-text', '--blue-text', '--lavender-text', '--warn'];
const SURFACE_TOKENS = ['--canvas', '--paper', '--raised', '--hover', '--soft-green', '--soft-sand', '--soft-red', '--soft-blue', '--soft-lavender'];
const SURFACE_ALIASES = ['--surface', '--green-soft', '--warn-soft', '--art', '--bar', '--scrim'];
const ACCENT_FILLS = ['--green', '--green-dark', '--chart-bar', '--chart-inner', '--sand'];
const LINE_TOKENS = ['--line', '--line-hover', '--green-line', '--sand-line', '--red-line', '--warn-line', '--focus'];

// Light "paper" that must stay light: the on-screen receipt and print document.
const PAPER = /^\.(receipt-(print-area|brand|meta|lines|line|total|payment|footer)|print-(document|signatures))/;
// Decorative art on the sign-in screen: light text on the dark art surface.
const ART = /^\.(login-art|art-|eyebrow\.light)/;
// Mid-tone fills that are meant to be bright on a dark surface (chart series, status dots, art ornaments).
const FILL_ALLOWED = /^\.(status-dot|notification-button i|a-(eight|three|two|one)|legend-dot|orbit-|trend-bar-track|connection-)/;
// Chart axis ticks and decorative art labels keep their small size on purpose.
const FLOOR_EXEMPT = /(\.orbit-core span|\.trend-column|\.chart-axis)/;

const allRules = [...parseCss(appCss), ...parseCss(analyticsCss)];
const rules = allRules.filter((rule) => !isPrint(rule) && !rule.selectors.every((s) => PAPER.test(s)));
const printRules = allRules.filter(isPrint);
const missing = new Set();
const resolved = (value) => resolveVars(value, tokens, missing);
const usedTokens = (value) => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);

test('palette: every text token is readable (AA 4.5:1) on every surface token', () => {
  const failures = [];
  for (const text of TEXT_TOKENS) {
    for (const surface of SURFACE_TOKENS) {
      const ratio = contrast(tokenColor(text), tokenColor(surface));
      if (ratio < 4.5) failures.push(`${text} on ${surface} = ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('palette: accent fills carry white text, chart colours stand out, the focus ring is visible', () => {
  for (const fill of ['--green', '--green-dark']) {
    assert.ok(contrast(tokenColor('--on-accent'), tokenColor(fill)) >= 4.5, `white on ${fill}`);
  }
  for (const surface of ['--canvas', '--paper', '--raised', '--hover']) {
    assert.ok(contrast(tokenColor('--chart-bar'), tokenColor(surface)) >= 3, `chart bar on ${surface}`);
    assert.ok(contrast(tokenColor('--chart-inner'), tokenColor(surface)) >= 3, `chart inner on ${surface}`);
    assert.ok(contrast(tokenColor('--focus'), tokenColor(surface)) >= 3, `focus ring on ${surface}`);
    assert.ok(contrast(tokenColor('--line-hover'), tokenColor(surface)) >= 2, `hover border on ${surface}`);
  }
});

test('palette: surfaces really are dark and ordered from canvas up to raised', () => {
  for (const name of SURFACE_TOKENS) assert.ok(luminance(tokenColor(name)) < 0.03, `${name} is a dark surface`);
  const order = ['--canvas', '--paper', '--raised', '--hover'].map((name) => luminance(tokenColor(name)));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'canvas < paper < raised < hover');
  assert.ok(luminance(tokenColor('--ink')) > 0.7, 'primary text is light');
});

test('theme is declared: color-scheme dark, canvas background, browser chrome colour', () => {
  assert.match(tokensCss, /:root\s*\{[^}]*color-scheme:\s*dark/);
  assert.match(tokensCss, /background:\s*var\(--canvas\)/);
  const meta = indexHtml.match(/<meta name="theme-color" content="(#[0-9a-fA-F]{6})"/);
  assert.ok(meta, 'theme-color meta exists');
  assert.equal(meta[1].toLowerCase(), tokens['--canvas'].toLowerCase(), 'theme-color equals the canvas token');
  assert.match(indexHtml, /<meta name="color-scheme" content="dark"/);
});

test('every var(--token) the stylesheets use is defined (no silent transparent backgrounds)', () => {
  for (const rule of allRules) for (const d of rule.decls) resolveVars(d.value, tokens, missing);
  assert.deepEqual([...missing], []);
});

test('text colours: only readable tokens; white only on accent fills; light literals only on the sign-in art', () => {
  const failures = [];
  const art = over(tokenColor('--scrim'), tokenColor('--art')); // darker than the art; worst case is the plain art colour below
  const artSurface = tokenColor('--art');
  for (const rule of rules) {
    const bg = declOf(rule, 'background', 'background-color');
    const onAccent = bg && /var\(--green(-dark)?\)/.test(bg.value);
    for (const d of rule.decls.filter((x) => ['color', 'fill', 'stroke'].includes(x.prop))) {
      if (/^(inherit|currentcolor|none|transparent|unset|initial)$/i.test(d.value)) continue;
      const literals = colorsIn(d.value);
      const names = usedTokens(d.value);
      for (const token of names) {
        const allowed = d.prop === 'color' ? [...TEXT_TOKENS, '--on-accent'] : [...TEXT_TOKENS, '--chart-bar', '--chart-inner', '--line'];
        if (!allowed.includes(token)) failures.push(`${rule.selector} { ${d.prop}: ${d.value} } uses ${token}`);
      }
      for (const { text, color } of literals) {
        const isWhite = color.r === 255 && color.g === 255 && color.b === 255;
        if (isWhite && onAccent) continue;
        if (rule.selectors.every((s) => ART.test(s))) {
          const ratio = contrast(color, artSurface);
          if (ratio < 4.5) failures.push(`${rule.selector} text ${text} on the art = ${ratio.toFixed(2)}`);
          continue;
        }
        failures.push(`${rule.selector} { ${d.prop}: ${text} } is a hard-coded colour outside the allowed places`);
      }
    }
  }
  assert.ok(art, 'scrim composites over the art colour');
  assert.deepEqual(failures, []);
});

test('backgrounds: surfaces and fills come from tokens; no light surface survives outside the allow-list', () => {
  const failures = [];
  for (const rule of rules) {
    for (const d of rule.decls.filter((x) => ['background', 'background-color', 'background-image'].includes(x.prop))) {
      if (/^(none|transparent|inherit|initial|unset)$/i.test(d.value)) continue;
      for (const token of usedTokens(d.value)) {
        if (![...SURFACE_TOKENS, ...SURFACE_ALIASES, ...ACCENT_FILLS, ...LINE_TOKENS].includes(token)) failures.push(`${rule.selector} background uses ${token}`);
      }
      for (const { text, color } of colorsIn(d.value)) {
        if (color.a < 1) continue; // translucent overlay or glass: composited on a dark surface
        if (luminance(color) <= 0.2) continue; // dark fill
        if (rule.selectors.every((s) => FILL_ALLOWED.test(s))) continue; // chart / status fills
        failures.push(`${rule.selector} { ${d.prop}: ${text} } is a light surface`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('borders and outlines: tokens, or dark/translucent literals; never a light hairline', () => {
  const failures = [];
  for (const rule of rules) {
    for (const d of rule.decls.filter((x) => /^(border(-(top|right|bottom|left))?(-color)?|outline(-color)?)$/.test(x.prop))) {
      for (const token of usedTokens(d.value)) {
        if (![...LINE_TOKENS, ...SURFACE_TOKENS, ...SURFACE_ALIASES, ...ACCENT_FILLS].includes(token)) failures.push(`${rule.selector} { ${d.prop}: ${d.value} } uses ${token}`);
      }
      for (const { text, color } of colorsIn(d.value)) {
        if (color.a < 1 || luminance(color) < 0.3) continue;
        failures.push(`${rule.selector} { ${d.prop}: ${text} } is a light border`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('the primary button and brand mark keep a readable accent fill', () => {
  for (const selector of ['.primary-button', '.brand-mark']) {
    const found = rules.filter((rule) => rule.selectors.includes(selector) && declOf(rule, 'background'));
    assert.ok(found.length > 0, `${selector} has a background`);
    for (const rule of found) assert.match(declOf(rule, 'background').value, /var\(--green(-dark)?\)/);
  }
});

test('receipt paper and print documents stay light so they read like paper', () => {
  const receipt = allRules.find((rule) => rule.selectors.includes('.receipt-print-area') && !isPrint(rule));
  assert.ok(receipt, '.receipt-print-area exists');
  const background = parseColor(declOf(receipt, 'background').value);
  const text = parseColor(declOf(receipt, 'color').value);
  assert.ok(contrast(text, background) >= 7, 'receipt text is readable on its paper');
  assert.ok(luminance(background) > 0.9, 'receipt paper is white');
  const failures = [];
  for (const rule of printRules) {
    for (const d of rule.decls.filter((x) => ['color', 'background', 'background-color'].includes(x.prop))) {
      if (/var\(--/.test(d.value)) failures.push(`${rule.selector} { ${d.prop}: ${d.value} } uses a dark-theme token in print`);
      for (const { text: literal, color } of colorsIn(d.value)) {
        if (d.prop === 'color' && luminance(color) > 0.2) failures.push(`print text ${literal} is too light`);
        if (d.prop !== 'color' && luminance(color) < 0.9) failures.push(`print background ${literal} is not white`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('usability floor: no tiny text (11px, tables and form fields 12px), except chart ticks and art labels', () => {
  const failures = [];
  for (const rule of rules) {
    if (rule.selectors.every((s) => FLOOR_EXEMPT.test(s))) continue;
    const size = fontSizePx(rule);
    if (size === null || size === 0) continue;
    const strict = /\.data-table td(?!.*small)|\binput\b|\bselect\b|\btextarea\b/.test(rule.selector);
    const min = strict ? 12 : 11;
    if (size < min) failures.push(`${rule.selector} uses ${size}px (min ${min}px)`);
  }
  assert.deepEqual(failures, []);
});

test('touch devices: inputs are 16px so iOS does not zoom, and search boxes show keyboard focus', () => {
  assert.match(appCss, /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*\{[^}]*input,select,textarea\{font-size:16px!important\}/);
  assert.match(appCss, /\.search-box:focus-within\{[^}]*border-color:var\(--focus\)/);
});

test('keyboard focus ring uses the focus token and is visible on every surface', () => {
  assert.match(tokensCss, /button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible\{outline:3px solid var\(--focus\)/);
});

test('form fields have a dark base: raised fill, light text, readable placeholders (no browser-default grey boxes)', () => {
  const base = parseCss(tokensCss).find((rule) => rule.selector === 'input,select,textarea');
  assert.ok(base, 'base rule for form fields exists in tokens.css');
  assert.equal(declOf(base, 'background-color').value, 'var(--raised)');
  assert.equal(declOf(base, 'color').value, 'var(--ink)');
  const placeholder = parseCss(tokensCss).find((rule) => rule.selector.includes('::placeholder'));
  assert.equal(declOf(placeholder, 'color').value, 'var(--faint)');
  assert.ok(contrast(tokenColor('--faint'), tokenColor('--raised')) >= 4.5, 'placeholder text is readable on a field');
});

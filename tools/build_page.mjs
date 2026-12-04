// Builds dist/acme-bank.html: one self-contained file (styles and scripts inlined) for sharing a live preview.
// Modules are joined in dependency order with their import lines removed, so every top-level name
// across src/ must be unique.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');

async function order(entry, seen = new Set(), out = []) {
  if (seen.has(entry)) return out;
  seen.add(entry);
  const text = await readFile(path.join(SRC, entry), 'utf8');
  for (const m of text.matchAll(/^import\s+[^;]*?from\s+'\.\/([\w.-]+)';?\s*$/gm)) await order(m[1], seen, out);
  out.push({ entry, text });
  return out;
}

export async function build() {
  const modules = await order('app.js');
  if (!modules.some(m => m.entry === 'icons.js')) modules.unshift({ entry: 'icons.js', text: await readFile(path.join(SRC, 'icons.js'), 'utf8') });
  const names = new Map();
  const js = modules.map(({ entry, text }) => {
    const body = text.replace(/^import\s+[^;]*?from\s+'[^']+';?\s*$/gm, '').replace(/^export\s+(?=(async\s+)?(function|const|let|class)\b)/gm, '');
    for (const m of body.matchAll(/^(?:async\s+)?(?:function\s+|const\s+|let\s+|class\s+)([A-Za-z_$][\w$]*)/gm)) {
      if (names.has(m[1])) throw new Error(`"${m[1]}" is declared in both ${names.get(m[1])} and ${entry}; rename one`);
      names.set(m[1], entry);
    }
    return `// ---- ${entry}\n${body.trim()}\n`;
  }).join('\n');
  const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
  const css = await readFile(path.join(ROOT, 'styles.css'), 'utf8');
  const boot = "document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', ICONS[el.dataset.icon]));\nstart();";
  const safe = s => s.replace(/<\/(script|style)/gi, '<\\/$1');
  const out = html
    .replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${safe(css)}\n</style>`)
    .replace(/<script type="module">[\s\S]*?<\/script>/, () => `<script>\n(() => {\n'use strict';\n${safe(js)}\n${boot}\n})();\n</script>`);
  await mkdir(path.join(ROOT, 'dist'), { recursive: true });
  const file = path.join(ROOT, 'dist', 'acme-bank.html');
  await writeFile(file, out);
  // The same page without the document wrapper, for hosts that add their own (a published preview).
  const fragment = out.replace(/^<!doctype html>\s*<html[^>]*>\s*<head>\s*/i, '').replace(/<meta charset="utf-8">\s*<meta name="viewport"[^>]*>\s*/, '')
    .replace(/<\/head>\s*<body>\s*/, '\n').replace(/\s*<\/body>\s*<\/html>\s*$/, '\n');
  await writeFile(path.join(ROOT, 'dist', 'preview.html'), fragment);
  return file;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log('wrote ' + path.relative(ROOT, await build()));
}

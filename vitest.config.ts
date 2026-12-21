import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';

// Creating a jsdom environment for each of the ~570 test files was ~45% of a full run. Test files that never touch
// a browser global run in the node environment; a file stays in jsdom when it mentions a DOM API, renders React, or
// declares its own `@vitest-environment`. A file that is misclassified fails at once with "x is not defined":
// add `// @vitest-environment jsdom` to it.
const DOM_USE =
  /\b(document|window|navigator|localStorage|sessionStorage|HTML\w*Element|MutationObserver|IntersectionObserver|ResizeObserver|matchMedia|requestAnimationFrame|cancelAnimationFrame|customElements|DOMParser|getComputedStyle|\w*Event|FileReader|Notification|indexedDB|renderHook|jsdom|self|screen|Image|history|location)\b|@testing-library|from ['"]react(-dom)?['"]|@vitest-environment|fake-indexeddb|from ['"][^'"]*\.tsx['"]/;

function testFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) testFiles(full, out);
    else if (/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

// Files that reach the DOM only through the code they import.
const DOM_FORCED: Record<string, true> = { 'src/lib/pwa/__tests__/device-features.test.ts': true };

const root = __dirname;
const dom: string[] = [];
const node: string[] = [];
for (const file of testFiles(path.join(root, 'src'))) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  if (file.endsWith('.tsx') || DOM_FORCED[rel] || DOM_USE.test(fs.readFileSync(file, 'utf8'))) dom.push(rel);
  else node.push(rel);
}

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    coverage: {
      provider: 'v8',
      include: ['src/lib/**', 'src/app/api/**', 'src/validation/**'],
    },
    projects: [
      { extends: true, test: { name: 'dom', environment: 'jsdom', include: dom } },
      { extends: true, test: { name: 'node', environment: 'node', include: node } },
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});

// After tsc: give relative imports in dist/ their .js extension, so the build runs as plain ES modules
// (a <script type="module">, Node, any bundler) and not only through a bundler that guesses extensions.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('./dist/', import.meta.url);
for (const f of readdirSync(dir).filter((n) => n.endsWith('.js') || n.endsWith('.d.ts'))) {
  const p = new URL(f, dir);
  writeFileSync(p, readFileSync(p, 'utf8').replace(/(from\s+['"])(\.\.?\/[^'"]+?)(['"])/g, (m, a, b, c) => (b.endsWith('.js') ? m : `${a}${b}.js${c}`)));
}

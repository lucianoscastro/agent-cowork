import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';

/**
 * The line between the core and the agents (docs/legal.md §3.1): an agent family imports the core only through its
 * public entry (src/core.ts), and the core imports no agent: it reads them from the families' list (src/agents/index.ts).
 */
const SRC = resolve(import.meta.dirname, '..', 'src');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith('.ts') ? [join(dir, d.name)] : []));
// Static imports and re-exports, and dynamic or type imports: what a module can reach.
const imports = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|^import\s+)'([^']+)'/gm)].map((m) => m[1]).filter((s) => s.startsWith('.'));

test('boundary: an agent family reaches the core only through src/core.ts', () => {
  const agents = join(SRC, 'agents');
  const offenders: string[] = [];
  for (const file of files(agents).filter((f) => f !== join(agents, 'index.ts'))) {
    const family = relative(agents, file).split('/')[0];
    for (const spec of imports(file)) {
      const target = resolve(dirname(file), spec);
      const inFamily = target.startsWith(join(agents, family) + '/');
      if (!inFamily && target !== join(SRC, 'core.ts')) offenders.push(`${relative(SRC, file)} imports ${spec}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('boundary: the core imports no agent; only the registry reads the families list', () => {
  const offenders = files(SRC)
    .filter((f) => !f.startsWith(join(SRC, 'agents') + '/'))
    .flatMap((file) => imports(file).filter((spec) => resolve(dirname(file), spec).startsWith(join(SRC, 'agents') + '/')).map((spec) => `${relative(SRC, file)} imports ${spec}`))
    .filter((o) => o !== 'registry.ts imports ./agents/index.ts');
  assert.deepEqual(offenders, []);
});

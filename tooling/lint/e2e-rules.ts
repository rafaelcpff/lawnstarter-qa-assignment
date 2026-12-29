import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface Finding { rule: string; line: number; text: string }

const LINE_RULES: Array<{ rule: string; re: RegExp }> = [
  { rule: 'hard-sleep', re: /waitForTimeout\s*\(/ },
  { rule: 'xpath', re: /xpath=|\/\/\*?\[@|locator\(\s*['"`]\/\// },
  { rule: 'nth-locator', re: /\.nth\(|\.first\(\)|\.last\(\)/ },
  { rule: 'force-click', re: /force:\s*true/ },
  { rule: 'networkidle', re: /networkidle/ },
  { rule: 'only', re: /\b(test|describe)\.only\(/ },
  { rule: 'skip', re: /\b(test|describe)\.skip\(/ },
  // literal email address in code (generators use template strings with ${...}, example.com domain allowed only via helper)
  { rule: 'hardcoded-email', re: /['"][\w.+-]+@[\w-]+\.[a-z]{2,}['"]/i },
];

export function lintSource(src: string): Finding[] {
  const findings: Finding[] = [];
  const lines = src.split('\n');
  lines.forEach((text, i) => {
    if (/^\s*(\/\/|\*)/.test(text)) return;
    for (const { rule, re } of LINE_RULES) {
      // Justified exception: `// e2e-allow:<rule> <reason>` on the same or the previous line.
      const allowed = new RegExp(`e2e-allow:${rule}\\b\\s+\\S`).test(`${lines[i - 1] ?? ''}\n${text}`);
      if (re.test(text) && !allowed) findings.push({ rule, line: i + 1, text: text.trim() });
    }
  });
  return findings;
}

/** File-level rules for spec files only. */
export function lintSpec(src: string): Finding[] {
  const findings = lintSource(src);
  if (!/@gate|@regression/.test(src)) findings.push({ rule: 'no-gate-tag', line: 1, text: 'spec has neither @gate nor @regression tag' });
  // every test(...) body must contain an expect(
  const tests = src.split(/(?=^[ \t]*test(?:\.\w+)?\()/m).filter((b) => /^\s*test(?:\.\w+)?\(/.test(b));
  tests.forEach((body) => {
    if (!/expect\(/.test(body)) findings.push({ rule: 'weak-assertion', line: src.split(body)[0].split('\n').length, text: 'test without any expect()' });
  });
  return findings;
}

function walk(p: string): string[] {
  if (statSync(p).isFile()) return [p];
  return readdirSync(p).flatMap((f) => walk(join(p, f)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const targets = process.argv.slice(2).length ? process.argv.slice(2) : ['tests'];
  let total = 0;
  for (const f of targets.flatMap(walk).filter((f) => f.endsWith('.ts'))) {
    const src = readFileSync(f, 'utf8');
    const res = f.endsWith('.spec.ts') ? lintSpec(src) : lintSource(src);
    for (const r of res) { total++; console.log(`${f}:${r.line}  [${r.rule}]  ${r.text}`); }
  }
  console.log(total ? `\n${total} finding(s)` : 'no findings');
  process.exit(total ? 1 : 0);
}

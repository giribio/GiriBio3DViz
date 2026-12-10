import fs from 'node:fs';
import path from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/** Writes compat-results/matrix.md: scenarios (rows) x projects (columns). */
export default class MatrixReporter implements Reporter {
  private rows = new Map<string, Map<string, string>>();
  private projects = new Set<string>();
  private env = new Map<string, string>();

  onTestEnd(test: TestCase, result: TestResult) {
    const project = test.parent.project()?.name ?? '?';
    this.projects.add(project);
    const title = test.title;
    const icon = { passed: 'PASS', failed: 'FAIL', timedOut: 'FAIL (timeout)', skipped: 'skip', interrupted: 'FAIL' }[
      result.status
    ] ?? result.status;
    if (!this.rows.has(title)) this.rows.set(title, new Map());
    this.rows.get(title)!.set(project, icon);
    const tier = test.annotations.find((a) => a.type === 'tier')?.description;
    const gpu = test.annotations.find((a) => a.type === 'gpu')?.description;
    if (tier || gpu) this.env.set(project, `${tier ?? '?'} on ${gpu ?? '?'}`);
  }

  onEnd(_result: FullResult) {
    const cols = [...this.projects];
    const lines = [
      '# Compatibility matrix',
      '',
      `_Generated ${new Date().toISOString()}_`,
      '',
      `| Scenario | ${cols.join(' | ')} |`,
      `| --- | ${cols.map(() => '---').join(' | ')} |`,
      ...[...this.rows].map(([t, m]) => `| ${t} | ${cols.map((c) => m.get(c) ?? '-').join(' | ')} |`),
      '',
      '## Detected environment',
      ...cols.map((c) => `- **${c}**: ${this.env.get(c) ?? 'n/a'}`),
      '',
    ];
    const dir = path.resolve('compat-results');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'matrix.md'), lines.join('\n'));
  }
}

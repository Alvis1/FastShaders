import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('cards re-measure through useRemeasureNode', () => {
  it("no card calls React Flow's own hook: N of those calls are N passes over every node", () => {
    const files = readdirSync(__dirname).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f) && f !== 'useRemeasureNode.ts');
    const using = files.filter((f) => /\buseUpdateNodeInternals\s*\(/.test(readFileSync(join(__dirname, f), 'utf8')));
    expect(files.length).toBeGreaterThan(20);
    expect(using).toEqual([]);
  });
});

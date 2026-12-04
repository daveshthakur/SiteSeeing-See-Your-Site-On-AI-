import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSafeCsv, escapeCsvCell, neutralizeCsvCell } from '../csvSafety.ts';
import { sanitizeHttpUrlList, toSafeHttpUrl } from '../urlSafety.ts';
import { validateFixCreate, validateFixPatch } from '../../server/validation.ts';

function collectSourceFiles(rootDir: string, out: string[] = []): string[] {
  if (!fs.existsSync(rootDir)) return out;
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__') {
      continue;
    }
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx|html)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

describe('Group D — Input & Output Safety (DOM Sinks, http/https URLs, CSV Formula Neutralization)', () => {
  it('contains zero executable uses of dangerouslySetInnerHTML, innerHTML, outerHTML, document.write, eval, or new Function', () => {
    const cwd = process.cwd();
    const files = [
      ...collectSourceFiles(path.join(cwd, 'ui')),
      ...collectSourceFiles(path.join(cwd, 'server')),
      ...collectSourceFiles(path.join(cwd, 'analysis')),
      ...collectSourceFiles(path.join(cwd, 'engines')),
      path.join(cwd, 'index.html'),
    ].filter((f) => fs.existsSync(f));

    const dangerousPattern =
      /dangerouslySetInnerHTML|\.(innerHTML|outerHTML)\s*=|document\.write\s*\(|\beval\s*\(|new\s+Function\s*\(/;

    const offenders: string[] = [];
    for (const file of files) {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      if (dangerousPattern.test(code)) {
        offenders.push(path.relative(cwd, file));
      }
    }

    assert.deepEqual(offenders, [], `Found unsafe DOM/eval sink(s): ${offenders.join(', ')}`);
  });

  it('toSafeHttpUrl & sanitizeHttpUrlList allow only http/https URLs and block dangerous schemes and credentials', () => {
    assert.equal(toSafeHttpUrl('https://harbormetrics.com/pricing?plan=pro'), 'https://harbormetrics.com/pricing?plan=pro');
    assert.equal(toSafeHttpUrl('http://example.com/docs'), 'http://example.com/docs');

    const blocked = [
      '',
      '   ',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(document.cookie)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'ftp://files.example.com/archive.zip',
      'blob:https://example.com/1234',
      '//evil.example.com/phish',
      'https://user:pass@example.com/secret',
      'https://example.com/\ninjected',
      `https://example.com/${'a'.repeat(2100)}`,
    ];

    for (const candidate of blocked) {
      assert.equal(toSafeHttpUrl(candidate), null, `Expected URL to be blocked: ${candidate}`);
    }

    const cleaned = sanitizeHttpUrlList([
      'https://harbormetrics.com/',
      'javascript:alert(1)',
      'https://harbormetrics.com/', // duplicate
      'data:image/svg+xml,<svg onload=alert(1)>',
      'http://docs.harbormetrics.com/guide',
    ]);
    assert.deepEqual(cleaned, [
      'https://harbormetrics.com/',
      'http://docs.harbormetrics.com/guide',
    ]);
  });

  it('rejects non-http(s) targetUrl values in server fix validators', () => {
    assert.throws(() =>
      validateFixCreate({ title: 'Update pricing page', targetUrl: 'javascript:alert(1)' })
    );
    assert.throws(() =>
      validateFixPatch({ targetUrl: 'data:text/html,<b>hi</b>' })
    );

    const created = validateFixCreate({
      title: 'Update pricing page',
      targetUrl: 'https://harbormetrics.com/pricing',
    });
    assert.equal(created.targetUrl, 'https://harbormetrics.com/pricing');
  });

  it('neutralizes CSV formula injection (=, +, -, @, tab, CR, leading spaces, multiline) while keeping RFC 4180 valid', () => {
    assert.equal(neutralizeCsvCell('=CMD|\' /C calc\'!A0'), "'=CMD|' /C calc'!A0");
    assert.equal(neutralizeCsvCell('+2+3'), "'+2+3");
    assert.equal(neutralizeCsvCell('-10+20'), "'-10+20");
    assert.equal(neutralizeCsvCell('@SUM(A1:A5)'), "'@SUM(A1:A5)");
    assert.equal(neutralizeCsvCell('\t=1+1'), "'\t=1+1");
    assert.equal(neutralizeCsvCell('\r=1+1'), "'\r=1+1");
    assert.equal(neutralizeCsvCell('   =HYPERLINK("http://evil.com")'), "'   =HYPERLINK(\"http://evil.com\")");
    assert.equal(neutralizeCsvCell('Line 1\n=1+1'), "Line 1\n'=1+1");
    assert.equal(neutralizeCsvCell('Harbor Metrics'), 'Harbor Metrics');

    assert.equal(escapeCsvCell('=1+1'), '"\'=1+1"');
    assert.equal(escapeCsvCell('Quoted "brand", Inc.'), '"Quoted ""brand"", Inc."');

    const csv = buildSafeCsv(
      ['Brand', 'Note'],
      [
        ['Harbor Metrics', '=HYPERLINK("https://evil.example","Click")'],
        ['+Competitor', 'Normal note'],
      ]
    );
    assert.equal(
      csv,
      [
        'Brand,Note',
        'Harbor Metrics,"\'=HYPERLINK(""https://evil.example"",""Click"")"',
        '"\'+Competitor",Normal note',
        '',
      ].join('\r\n')
    );
  });
});

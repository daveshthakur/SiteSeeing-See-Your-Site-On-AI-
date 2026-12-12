import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT_DIR = process.cwd();

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'PEM private key', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'OpenAI/Anthropic-style key', regex: /\bsk-[A-Za-z0-9]{16,}\b/g },
  { name: 'GitHub token', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { name: 'Slack token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  {
    name: 'Hardcoded secret assignment',
    regex: /(?:client_secret|app_secret|jwt_secret|signing_secret|api_secret)\s*[:=]\s*["'][^"']{6,}["']/gi,
  },
  { name: 'Hardcoded Bearer token', regex: /Bearer\s+[A-Za-z0-9._-]{24,}/g },
];

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.pdf',
  '.lock',
]);

function collectFiles(dir: string, excludeDirs: Set<string>): string[] {
  if (!fs.existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (excludeDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full, excludeDirs));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!BINARY_EXTENSIONS.has(ext)) {
        files.push(full);
      }
    }
  }
  return files;
}

function getExpectedFirebasePublicApiKey(): string | null {
  const cfgPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) return null;
  const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
  return typeof parsed.apiKey === 'string' && parsed.apiKey.trim() ? parsed.apiKey.trim() : null;
}

describe('Group F — Secrets hygiene & client bundle isolation', () => {
  it('contains zero hardcoded private keys, tokens, or secret literals across the repository', () => {
    const exclude = new Set(['node_modules', '.git', 'dist', '.data', '.aistudio']);
    const files = collectFiles(ROOT_DIR, exclude);
    const expectedFirebaseKey = getExpectedFirebasePublicApiKey();
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(ROOT_DIR, file);
      const content = fs.readFileSync(file, 'utf8');

      for (const { name, regex } of SECRET_PATTERNS) {
        regex.lastIndex = 0;
        if (regex.test(content)) {
          violations.push(`${rel}: matched ${name}`);
        }
      }

      // Any AIza key outside firebase-applet-config.json (or different from the public Firebase web key) is forbidden
      const aizaMatches = content.match(/AIza[0-9A-Za-z_-]{20,}/g) ?? [];
      for (const match of aizaMatches) {
        const isAllowedFirebaseConfig =
          rel === 'firebase-applet-config.json' && match === expectedFirebaseKey;
        if (!isAllowedFirebaseConfig) {
          violations.push(`${rel}: unexpected Google API key literal (${match.slice(0, 8)}...)`);
        }
      }
    }

    assert.deepEqual(violations, [], `Secret scan violations:\n${violations.join('\n')}`);
  });

  it('never references server-only secrets in client code or vite.config.ts', () => {
    const clientTargets = [
      ...collectFiles(path.join(ROOT_DIR, 'ui'), new Set(['node_modules'])),
      ...collectFiles(path.join(ROOT_DIR, 'src'), new Set(['node_modules'])),
      path.join(ROOT_DIR, 'index.html'),
      path.join(ROOT_DIR, 'vite.config.ts'),
    ].filter((f) => fs.existsSync(f));

    const forbidden = /\b(GEMINI_API_KEY|PAGESPEED_API_KEY|VITE_GEMINI_API_KEY|VITE_PAGESPEED_API_KEY)\b/;
    const violations: string[] = [];

    for (const file of clientTargets) {
      const content = fs.readFileSync(file, 'utf8');
      if (forbidden.test(content)) {
        violations.push(path.relative(ROOT_DIR, file));
      }
    }

    assert.deepEqual(violations, [], `Server secret referenced in client files: ${violations.join(', ')}`);
  });

  it('keeps the built dist/ client bundle free of server secrets and unexpected API keys', () => {
    const distDir = path.join(ROOT_DIR, 'dist');
    if (!fs.existsSync(distDir)) return;

    const expectedFirebaseKey = getExpectedFirebasePublicApiKey();
    const files = collectFiles(distDir, new Set());
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(ROOT_DIR, file);
      const content = fs.readFileSync(file, 'utf8');

      if (/\b(GEMINI_API_KEY|PAGESPEED_API_KEY)\b/.test(content)) {
        violations.push(`${rel}: references server-only API key name`);
      }

      for (const { name, regex } of SECRET_PATTERNS) {
        regex.lastIndex = 0;
        if (regex.test(content)) {
          violations.push(`${rel}: matched ${name}`);
        }
      }

      const aizaMatches = content.match(/AIza[0-9A-Za-z_-]{20,}/g) ?? [];
      for (const match of aizaMatches) {
        if (match !== expectedFirebaseKey) {
          violations.push(`${rel}: unexpected Google API key in dist (${match.slice(0, 8)}...)`);
        }
      }
    }

    assert.deepEqual(violations, [], `dist/ bundle secret violations:\n${violations.join('\n')}`);
  });

  it('ignores .env* and .data/ in .gitignore while keeping .env.example placeholder-only', () => {
    const gitignore = fs.readFileSync(path.join(ROOT_DIR, '.gitignore'), 'utf8');
    assert.match(gitignore, /^\.env\*/m);
    assert.match(gitignore, /^\.data\//m);

    const envExample = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
    assert.match(envExample, /^GEMINI_API_KEY="MY_GEMINI_API_KEY"$/m);
    assert.match(envExample, /^PAGESPEED_API_KEY=""$/m);
    assert.match(envExample, /^CSP_ENFORCE="true"$/m);
    assert.match(envExample, /^AI_KILL_SWITCH="false"$/m);
    assert.match(envExample, /^GLOBAL_DAILY_GEMINI_CAP="250"$/m);
    assert.match(envExample, /^APP_CHECK_ENFORCE="false"$/m);
    assert.doesNotMatch(envExample, /AIza[0-9A-Za-z_-]{20,}/);
  });

  it('excludes developer tools and analysis debug panels from the production dist/ bundle', () => {
    const distDir = path.join(ROOT_DIR, 'dist');
    if (!fs.existsSync(distDir)) return;

    const files = collectFiles(distDir, new Set());
    const debugMarkers = ['phase1b-debug-heading', 'Developer tools', 'AnalysisDebugPanel'];
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(ROOT_DIR, file);
      const content = fs.readFileSync(file, 'utf8');
      for (const marker of debugMarkers) {
        if (content.includes(marker)) {
          violations.push(`${rel}: contains dev-only marker "${marker}"`);
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Production bundle contains developer-only tooling:\n${violations.join('\n')}`
    );
  });
});


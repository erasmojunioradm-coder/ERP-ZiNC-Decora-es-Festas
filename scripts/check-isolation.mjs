import fs from 'node:fs';
import path from 'node:path';

const FORBIDDEN_PATTERNS = [
  {pattern: /\bcompanySwitcher\b/i, label: 'companySwitcher (seletor multiempresa)'},
  {pattern: /\btenantSelector\b/i, label: 'tenantSelector (seletor multiempresa)'},
  {pattern: /\btenant_id\b/i, label: 'tenant_id (isolamento multi-tenant proibido)'},
  {pattern: /\bbuffet_gastronomico\b/i, label: 'buffet_gastronomico (fora do escopo)'},
  {pattern: /\bficha_tecnica_prato\b/i, label: 'ficha_tecnica_prato (fora do escopo)'},
  {pattern: /\bescala_garcons\b/i, label: 'escala_garcons (fora do escopo)'},
  {pattern: /\brsvp_convidados\b/i, label: 'rsvp_convidados (fora do escopo)'},
];

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'release',
  'resources',
  'ci-logs',
  '.zinc-data',
  'public',
]);

const IGNORE_FILES = new Set([
  'check-isolation.mjs',
  'ci.yml',
  '01-fundacao.md',
  'isolamento.md',
]);

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.prisma', '.sql', '.html']);

const violations = [];

function scanDir(dir) {
  const entries = fs.readdirSync(dir, {withFileTypes: true});
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanDir(fullPath);
      continue;
    }
    if (IGNORE_FILES.has(entry.name)) continue;
    if (!CODE_EXTENSIONS.has(path.extname(entry.name))) continue;

    const content = fs.readFileSync(fullPath, 'utf8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.pattern.test(line)) {
          violations.push({
            file: path.relative(process.cwd(), fullPath),
            line: i + 1,
            rule: rule.label,
          });
        }
      }
    }
  }
}

scanDir(process.cwd());

if (violations.length > 0) {
  console.error('[check-isolation] Referências proibidas encontradas:');
  for (const v of violations) {
    console.error(`  - ${v.file}:${v.line} -> ${v.rule}`);
  }
  process.exit(1);
}

console.log('[check-isolation] Nenhuma referência proibida a multiempresa ou buffet encontrada.');

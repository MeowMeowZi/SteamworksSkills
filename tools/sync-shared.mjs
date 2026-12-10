import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const checkOnly = process.argv.includes('--check');

const sharedFiles = [
  {
    source: 'shared/references/native-steamworks.md',
    target: 'references/native-steamworks.md',
  },
  {
    source: 'shared/references/steampipe-upload.md',
    target: 'references/steampipe-upload.md',
  },
  {
    source: 'shared/scripts/resolve-apps.mjs',
    target: 'scripts/resolve-apps.mjs',
  },
  {
    source: 'shared/scripts/steampipe-build.mjs',
    target: 'scripts/steampipe-build.mjs',
  },
];

const clientDirs = [
  'antigravity/steamworks',
  'claude/steamworks',
  'codex/steamworks',
];

const normalizeLf = (text) => text.replace(/\r\n/g, '\n');

let hasIssue = false;

for (const entry of sharedFiles) {
  const srcPath = join(rootDir, entry.source);
  if (!existsSync(srcPath)) {
    console.error(`缺失共享源文件: ${entry.source}`);
    hasIssue = true;
    continue;
  }
  const rawSource = readFileSync(srcPath, 'utf8');
  if (checkOnly && rawSource.includes('\r\n')) {
    console.error(`共享源文件包含 CRLF 换行符: ${entry.source}`);
    hasIssue = true;
  }
  const content = normalizeLf(rawSource);

  for (const clientDir of clientDirs) {
    const relTarget = `${clientDir}/${entry.target}`;
    const targetPath = join(rootDir, relTarget);
    if (checkOnly) {
      if (!existsSync(targetPath)) {
        console.error(`缺失目标副本: ${relTarget}`);
        hasIssue = true;
        continue;
      }
      const targetContent = readFileSync(targetPath, 'utf8');
      if (targetContent !== content) {
        console.error(`副本与共享源不一致: ${relTarget} (源: ${entry.source})`);
        hasIssue = true;
      }
    } else {
      mkdirSync(dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, content, 'utf8');
      console.log(`已同步: ${entry.source} -> ${relTarget}`);
    }
  }
}

if (checkOnly) {
  if (hasIssue) {
    console.error('共享文件一致性校验失败，请运行 `npm run sync` 同步。');
    process.exitCode = 1;
  } else {
    console.log('共享文件一致性校验通过（三端与 shared/ 完全一致）。');
  }
} else if (hasIssue) {
  process.exitCode = 1;
}

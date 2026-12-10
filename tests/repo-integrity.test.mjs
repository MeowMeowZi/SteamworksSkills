import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const textExtensions = new Set(['.md', '.mjs', '.json', '.yaml', '.yml']);
const ignoredDirs = new Set(['.git', 'node_modules']);

function collectFiles(dir, result = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (ignoredDirs.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, result);
    } else if (textExtensions.has(extname(entry.name))) {
      result.push(full);
    }
  }
  return result;
}

test('shared/ 与三端客户端副本完全一致', () => {
  const syncCheck = spawnSync(process.execPath, [join(rootDir, 'tools', 'sync-shared.mjs'), '--check'], {
    encoding: 'utf8',
    cwd: rootDir,
  });
  assert.equal(syncCheck.status, 0, syncCheck.stderr || syncCheck.stdout);
});

test('三端 SKILL.md 具备合法 frontmatter 且 Antigravity 版无 Claude 专属变量', () => {
  for (const client of ['antigravity', 'claude', 'codex']) {
    const skillFile = join(rootDir, client, 'steamworks', 'SKILL.md');
    assert.equal(existsSync(skillFile), true, `缺少 ${skillFile}`);
    const content = readFileSync(skillFile, 'utf8');
    const match = content.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(match, `${client}/steamworks/SKILL.md 缺少合法 YAML frontmatter`);
    assert.match(match[1], /^name:\s*steamworks\s*$/m, `${client} name 字段不匹配`);
    assert.match(match[1], /^description:\s*\S+/m, `${client} description 字段为空`);
  }

  const agySkill = readFileSync(join(rootDir, 'antigravity', 'steamworks', 'SKILL.md'), 'utf8');
  assert.equal(agySkill.includes('${CLAUDE_SKILL_DIR}'), false, 'Antigravity SKILL.md 不应包含 ${CLAUDE_SKILL_DIR}');
  assert.equal(agySkill.includes('${CLAUDE_PROJECT_DIR}'), false, 'Antigravity SKILL.md 不应包含 ${CLAUDE_PROJECT_DIR}');
});

test('所有 Markdown 文档中的站内相对链接目标均真实存在', () => {
  const mdFiles = collectFiles(rootDir).filter((file) => extname(file) === '.md');
  const linkPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

  for (const mdFile of mdFiles) {
    const raw = readFileSync(mdFile, 'utf8');
    const withoutCodeBlocks = raw.replace(/```[\s\S]*?```/g, '');
    for (const match of withoutCodeBlocks.matchAll(linkPattern)) {
      const target = match[1];
      if (/^(https?:|mailto:|file:|customization:|#)/i.test(target)) continue;
      const cleanPath = target.split('#')[0];
      if (!cleanPath) continue;
      const resolved = resolve(dirname(mdFile), cleanPath);
      assert.equal(existsSync(resolved), true, `${mdFile} 中的链接目标不存在: ${target}`);
    }
  }
});

test('JSON Schema 合法且示例配置可被 resolve-apps.mjs 正常解析', () => {
  const schemaPath = join(rootDir, 'schemas', 'steamworks.schema.json');
  const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
  assert.equal(schema.type, 'object');
  assert.ok(schema.properties?.apps);
  assert.ok(schema.properties?.partner);
  assert.ok(schema.properties?.apps?.additionalProperties?.properties?.partner);
  assert.ok(schema.properties?.apps?.additionalProperties?.properties?.build);

  const res = spawnSync(
    process.execPath,
    [
      join(rootDir, 'antigravity', 'steamworks', 'scripts', 'resolve-apps.mjs'),
      '--project', rootDir,
      '--config', 'examples/steamworks.json',
    ],
    { encoding: 'utf8', cwd: rootDir },
  );
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.deepEqual(parsed.partner, { id: 123456, name: 'Example Studio Ltd.' });
  assert.equal(parsed.targets.length, 2);
  assert.equal(parsed.targets[1].parent, 'game');
  assert.ok(parsed.targets[0].build?.depots?.['1234561']);

  const steampipeHelp = spawnSync(
    process.execPath,
    [join(rootDir, 'antigravity', 'steamworks', 'scripts', 'steampipe-build.mjs'), '--help'],
    { encoding: 'utf8', cwd: rootDir },
  );
  assert.equal(steampipeHelp.status, 0, steampipeHelp.stderr);
  assert.match(steampipeHelp.stdout, /用法：node steampipe-build\.mjs/);
});

test('仓库所有文本文件统一使用 LF 换行符（无 CRLF）', () => {
  const files = collectFiles(rootDir);
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    assert.equal(content.includes('\r\n'), false, `检测到 CRLF 换行符: ${file}`);
  }
});

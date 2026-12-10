import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveApps } from './resolve-apps.mjs';

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const sensitiveFieldPattern = /pass(word|wd)?|secret|token|guard|cookie|credential/i;
const forbiddenCliFlags = new Set([
  '--password',
  '-p',
  '--pass',
  '--passwd',
  '--steam-guard',
  '--guard-code',
  '--secret',
  '--token',
]);

export const usage = `用法：node steampipe-build.mjs <doctor|preview|upload> --project <项目根目录> [选项]

子命令：
  doctor   纯只读环境体检（检查 steamcmd、local.json、配置、内容目录与账号名）
  preview  安全预演模式（强制 Preview=1 并剥离 SetLive，加 --no-exec 仅生成并校验 VDF）
  upload   真实构建上传（必须显式传 --execute；严禁 --set-live default）

常用选项：
  --project <dir>         游戏项目根目录（必填）
  --config <file>         指定 steamworks.json 路径
  --app <alias|appid>     指定目标 App 别名或数字 App ID
  --steamcmd <path>       指定 steamcmd 可执行文件或 Steamworks SDK 目录
  --user <account>        指定 SteamPipe 构建账号名（严禁传密码）
  --vdf <file>            指定手写 app_build_*.vdf（覆盖配置）
  --content-root <dir>    覆盖游戏构建内容目录
  --build-output <dir>    覆盖日志与缓存输出目录
  --desc <text>           本次构建说明
  --depot <id>            无配置快速预览/上传时指定的 Depot ID
  --no-exec               仅用于 preview：只生成/校验 VDF，不执行 steamcmd
  --execute               仅用于 upload：确认执行真实上传
  --set-live <branch>     仅用于 upload：上传后推送到非 default 测试分支
  --use-configured-branch 仅用于 upload：显式使用配置中 apps.<alias>.build.branch 分支
  --allow-vdf-setlive     仅用于 upload：允许手写 VDF 中预设的非 default SetLive 分支
  --timeout <seconds>     steamcmd 超时时间（秒，默认 preview=120 / upload=1800，0 表示不限时）
  --json                  以 JSON 格式输出结构化结果
  --help                  显示本帮助信息`;

function isFileSafe(filePath, existsFn = existsSync, statFn = statSync) {
  try {
    return existsFn(filePath) && statFn(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirSafe(dirPath, existsFn = existsSync, statFn = statSync) {
  try {
    return existsFn(dirPath) && statFn(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function assertSafeVdfString(value, label) {
  if (!isNonEmptyString(value)) {
    throw new Error(`${label} 不能为空。`);
  }
  if (/[\r\n"]/.test(value)) {
    throw new Error(`${label} 包含非法字符（换行符或双引号），无法写入 VDF。`);
  }
  return value;
}

export function getLocalConfigPath({ env = process.env, homeDir = homedir() } = {}) {
  const override = env.STEAMWORKS_LOCAL_CONFIG;
  if (isNonEmptyString(override)) {
    return resolve(override.trim());
  }
  return join(homeDir, '.steamworks-skills', 'local.json');
}

export function loadLocalConfig({
  env = process.env,
  homeDir = homedir(),
  existsFn = existsSync,
  statFn = statSync,
  readFileFn = readFileSync,
} = {}) {
  const configPath = getLocalConfigPath({ env, homeDir });
  if (!isFileSafe(configPath, existsFn, statFn)) {
    return { path: configPath, exists: false, data: {} };
  }
  const raw = JSON.parse(readFileFn(configPath, 'utf8').replace(/^\uFEFF/, ''));
  if (!isMap(raw)) {
    throw new Error(`本机配置 ${configPath} 必须是 JSON 对象。`);
  }
  const allowed = new Set(['steamcmdPath', 'steamworksSdkDir', 'buildAccount']);
  for (const key of Object.keys(raw)) {
    if (sensitiveFieldPattern.test(key)) {
      throw new Error(`安全拦截：本机配置 ${configPath} 禁止存放敏感凭据字段 "${key}"。`);
    }
    if (!allowed.has(key)) {
      throw new Error(`本机配置 ${configPath} 包含不支持的字段 "${key}"。`);
    }
    if (!isNonEmptyString(raw[key])) {
      throw new Error(`本机配置 ${configPath} 的字段 "${key}" 需要非空文本。`);
    }
  }
  return { path: configPath, exists: true, data: raw };
}

function getPlatformRelativeCandidates(platform, arch) {
  if (platform === 'win32') {
    return [
      'builder/steamcmd.exe',
      'sdk/tools/ContentBuilder/builder/steamcmd.exe',
      'tools/ContentBuilder/builder/steamcmd.exe',
      'ContentBuilder/builder/steamcmd.exe',
      'steamcmd.exe',
    ];
  }
  if (platform === 'darwin') {
    return [
      'builder_osx/steamcmd.sh',
      'builder_osx/steamcmd',
      'sdk/tools/ContentBuilder/builder_osx/steamcmd.sh',
      'tools/ContentBuilder/builder_osx/steamcmd.sh',
      'ContentBuilder/builder_osx/steamcmd.sh',
      'steamcmd.sh',
      'steamcmd',
    ];
  }
  if (arch === 'arm64') {
    return [
      'builder_linuxarm64/steamcmd.sh',
      'builder_linuxarm64/linuxarm64/steamcmd',
      'sdk/tools/ContentBuilder/builder_linuxarm64/steamcmd.sh',
      'tools/ContentBuilder/builder_linuxarm64/steamcmd.sh',
      'ContentBuilder/builder_linuxarm64/steamcmd.sh',
      'builder_linux/steamcmd.sh',
      'sdk/tools/ContentBuilder/builder_linux/steamcmd.sh',
      'steamcmd.sh',
      'steamcmd',
    ];
  }
  return [
    'builder_linux/steamcmd.sh',
    'builder_linux/linux32/steamcmd',
    'sdk/tools/ContentBuilder/builder_linux/steamcmd.sh',
    'tools/ContentBuilder/builder_linux/steamcmd.sh',
    'ContentBuilder/builder_linux/steamcmd.sh',
    'steamcmd.sh',
    'steamcmd',
  ];
}

function resolveCandidateToExecutable(candidatePath, {
  platform = process.platform,
  arch = process.arch,
  existsFn = existsSync,
  statFn = statSync,
} = {}) {
  if (!isNonEmptyString(candidatePath)) return null;
  const resolved = resolve(candidatePath.trim());
  if (isFileSafe(resolved, existsFn, statFn)) {
    return resolved;
  }
  if (isDirSafe(resolved, existsFn, statFn)) {
    for (const rel of getPlatformRelativeCandidates(platform, arch)) {
      const target = join(resolved, rel);
      if (isFileSafe(target, existsFn, statFn)) {
        return target;
      }
    }
  }
  return null;
}

function findDownloadsSdkDirs(homeDir, existsFn, statFn, readdirFn) {
  const downloadsDir = join(homeDir, 'Downloads');
  if (!isDirSafe(downloadsDir, existsFn, statFn)) return [];
  try {
    return readdirFn(downloadsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^steamworks_sdk/i.test(entry.name))
      .map((entry) => join(downloadsDir, entry.name))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

export function locateSteamCmd({
  cliSteamcmd,
  env = process.env,
  localConfig = {},
  homeDir = homedir(),
  platform = process.platform,
  arch = process.arch,
  existsFn = existsSync,
  statFn = statSync,
  readdirFn = readdirSync,
} = {}) {
  const checked = [];
  const checkSource = (source, rawPath) => {
    if (!isNonEmptyString(rawPath)) return null;
    checked.push({ source, path: rawPath });
    const found = resolveCandidateToExecutable(rawPath, { platform, arch, existsFn, statFn });
    return found ? { found: true, path: found, source, checked } : null;
  };

  if (isNonEmptyString(cliSteamcmd)) {
    const hit = checkSource('cli:--steamcmd', cliSteamcmd);
    if (hit) return hit;
    throw new Error(`--steamcmd 指定的路径无效或未找到 steamcmd 可执行文件：${cliSteamcmd}`);
  }

  for (const [source, value] of [
    ['env:STEAMCMD_PATH', env.STEAMCMD_PATH],
    ['env:STEAMWORKS_SDK_DIR', env.STEAMWORKS_SDK_DIR],
  ]) {
    const hit = checkSource(source, value);
    if (hit) return hit;
  }

  for (const [source, value] of [
    ['local.json:steamcmdPath', localConfig.steamcmdPath],
    ['local.json:steamworksSdkDir', localConfig.steamworksSdkDir],
  ]) {
    const hit = checkSource(source, value);
    if (hit) return hit;
  }

  const commonRoots = platform === 'win32'
    ? [
        'C:\\steamcmd\\steamcmd.exe',
        'C:\\Tools\\steamcmd\\steamcmd.exe',
        'C:\\Tools\\steamworks_sdk',
        join(homeDir, 'steamcmd', 'steamcmd.exe'),
        join(homeDir, 'steamworks_sdk'),
        ...findDownloadsSdkDirs(homeDir, existsFn, statFn, readdirFn),
      ]
    : [
        join(homeDir, 'steamworks_sdk'),
        join(homeDir, 'steamcmd', 'steamcmd.sh'),
        join(homeDir, '.local', 'share', 'steamcmd', 'steamcmd.sh'),
        '/usr/games/steamcmd',
        '/usr/local/bin/steamcmd',
        ...findDownloadsSdkDirs(homeDir, existsFn, statFn, readdirFn),
      ];

  for (const candidate of commonRoots) {
    const hit = checkSource('default-path', candidate);
    if (hit) return hit;
  }

  const pathVar = env.PATH || env.Path || '';
  const pathSep = platform === 'win32' ? ';' : ':';
  const exeNames = platform === 'win32' ? ['steamcmd.exe'] : ['steamcmd.sh', 'steamcmd'];
  for (const dir of pathVar.split(pathSep).filter((item) => isNonEmptyString(item))) {
    for (const exe of exeNames) {
      const hit = checkSource('env:PATH', join(dir.trim(), exe));
      if (hit) return hit;
    }
  }

  return { found: false, path: null, source: null, checked };
}

export function resolveBuildAccount({ cliUser, env = process.env, target, localConfig = {} } = {}) {
  if (isNonEmptyString(cliUser)) {
    return { account: cliUser.trim(), source: 'cli:--user' };
  }
  if (isNonEmptyString(env.STEAM_BUILD_USER)) {
    return { account: env.STEAM_BUILD_USER.trim(), source: 'env:STEAM_BUILD_USER' };
  }
  if (isNonEmptyString(target?.build?.account)) {
    return { account: target.build.account.trim(), source: 'steamworks.json:build.account' };
  }
  if (isNonEmptyString(localConfig?.buildAccount)) {
    return { account: localConfig.buildAccount.trim(), source: 'local.json:buildAccount' };
  }
  return { account: null, source: null };
}

// --- 轻量级 Valve KeyValues (VDF) 词法与结构解析器 ---

function tokenizeVdf(text) {
  const tokens = [];
  let i = 0;
  const len = text.length;
  while (i < len) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < len && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '{' || ch === '}') {
      tokens.push({ type: ch, value: ch });
      i += 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      let buf = '';
      let closed = false;
      while (i < len) {
        const cur = text[i];
        if (cur === '\\' && i + 1 < len) {
          buf += cur + text[i + 1];
          i += 2;
          continue;
        }
        if (cur === '"') {
          i += 1;
          closed = true;
          break;
        }
        buf += cur;
        i += 1;
      }
      if (!closed) {
        throw new Error('VDF 解析失败：存在未闭合的双引号字符串。');
      }
      tokens.push({ type: 'string', value: buf });
      continue;
    }
    let buf = '';
    while (i < len && !/[\s{}"]/.test(text[i]) && !(text[i] === '/' && text[i + 1] === '/')) {
      buf += text[i];
      i += 1;
    }
    tokens.push({ type: 'string', value: buf });
  }
  return tokens;
}

export function parseVdfAst(text) {
  const tokens = tokenizeVdf(text);
  let pos = 0;

  function parseEntries(expectClosingBrace) {
    const entries = [];
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.type === '}') {
        if (!expectClosingBrace) {
          throw new Error('VDF 解析失败：出现多余的 "}"。');
        }
        pos += 1;
        return entries;
      }
      if (tok.type !== 'string') {
        throw new Error(`VDF 解析失败：意外的符号 "${tok.value}"。`);
      }
      const key = tok.value;
      pos += 1;
      if (pos >= tokens.length) {
        throw new Error(`VDF 解析失败：键 "${key}" 缺少对应的值或块。`);
      }
      const next = tokens[pos];
      if (next.type === '{') {
        pos += 1;
        const children = parseEntries(true);
        entries.push({ key, kind: 'block', children });
      } else if (next.type === 'string') {
        pos += 1;
        entries.push({ key, kind: 'scalar', value: next.value });
      } else {
        throw new Error(`VDF 解析失败：键 "${key}" 后出现意外符号 "${next.value}"。`);
      }
    }
    if (expectClosingBrace) {
      throw new Error('VDF 解析失败：块缺少闭合 "}"。');
    }
    return entries;
  }

  return parseEntries(false);
}

function serializeVdfEntries(entries, depth = 0) {
  const indent = '\t'.repeat(depth);
  const lines = [];
  for (const entry of entries) {
    if (entry.kind === 'scalar') {
      lines.push(`${indent}"${assertSafeVdfString(entry.key, 'VDF 键')}" "${assertSafeVdfString(String(entry.value), entry.key)}"`);
    } else {
      lines.push(`${indent}"${assertSafeVdfString(entry.key, 'VDF 块名')}"`);
      lines.push(`${indent}{`);
      lines.push(...serializeVdfEntries(entry.children, depth + 1));
      lines.push(`${indent}}`);
    }
  }
  return lines;
}

function findEntryCaseInsensitive(entries, keyLower) {
  return entries.find((entry) => entry.key.toLowerCase() === keyLower);
}

function scanVdfSensitiveKeys(entries, trail = []) {
  for (const entry of entries) {
    if (sensitiveFieldPattern.test(entry.key)) {
      throw new Error(`安全拦截：VDF (${[...trail, entry.key].join('.')}) 禁止包含密码、令牌或敏感字段。`);
    }
    if (entry.kind === 'block') {
      scanVdfSensitiveKeys(entry.children, [...trail, entry.key]);
    }
  }
}

function setOrReplaceScalar(entries, keyName, value) {
  const keyLower = keyName.toLowerCase();
  const idx = entries.findIndex((entry) => entry.kind === 'scalar' && entry.key.toLowerCase() === keyLower);
  const nextEntry = { key: keyName, kind: 'scalar', value: String(value) };
  if (idx >= 0) {
    entries[idx] = nextEntry;
  } else {
    entries.push(nextEntry);
  }
}

function removeEntriesByKey(entries, keyName) {
  const keyLower = keyName.toLowerCase();
  return entries.filter((entry) => entry.key.toLowerCase() !== keyLower);
}

function cloneAst(entries) {
  return entries.map((entry) => (
    entry.kind === 'block'
      ? { key: entry.key, kind: 'block', children: cloneAst(entry.children) }
      : { key: entry.key, kind: 'scalar', value: entry.value }
  ));
}

function rewritePathInPlace(entries, keyLower, baseDir) {
  const entry = entries.find((item) => item.kind === 'scalar' && item.key.toLowerCase() === keyLower);
  if (entry && isNonEmptyString(entry.value)) {
    entry.value = resolve(baseDir, entry.value);
  }
}

function rewriteDepotVdfIfExternal(depotVdfAbsPath, generatedDir, depotIdHint) {
  if (!isFileSafe(depotVdfAbsPath)) {
    throw new Error(`手写 VDF 引用的 Depot 文件不存在：${depotVdfAbsPath}`);
  }
  const depotDir = dirname(depotVdfAbsPath);
  const ast = parseVdfAst(readFileSync(depotVdfAbsPath, 'utf8'));
  scanVdfSensitiveKeys(ast);
  const rootBlock = findEntryCaseInsensitive(ast, 'depotbuild') ?? ast[0];
  if (rootBlock?.kind === 'block') {
    rewritePathInPlace(rootBlock.children, 'contentroot', depotDir);
    rewritePathInPlace(rootBlock.children, 'installscript', depotDir);
  }
  const prefix = isNonEmptyString(String(depotIdHint ?? '')) ? `derived_${depotIdHint}_` : 'derived_';
  const outPath = join(generatedDir, `${prefix}${basename(depotVdfAbsPath)}`);
  mkdirSync(generatedDir, { recursive: true });
  writeFileSync(outPath, serializeVdfEntries(ast).join('\n') + '\n', 'utf8');
  return outPath;
}

export function inspectCustomVdf(vdfPath) {
  const absPath = resolve(vdfPath);
  if (!isFileSafe(absPath)) {
    throw new Error(`手写 VDF 文件不存在：${absPath}`);
  }
  const ast = parseVdfAst(readFileSync(absPath, 'utf8'));
  scanVdfSensitiveKeys(ast);
  const appBuildBlock = findEntryCaseInsensitive(ast, 'appbuild');
  if (!appBuildBlock || appBuildBlock.kind !== 'block') {
    throw new Error(`手写 VDF 缺少顶层 "AppBuild" 块：${absPath}`);
  }
  const children = appBuildBlock.children;
  const appIdEntry = findEntryCaseInsensitive(children, 'appid');
  const setLiveEntry = findEntryCaseInsensitive(children, 'setlive');
  const previewEntry = findEntryCaseInsensitive(children, 'preview');
  const contentRootEntry = findEntryCaseInsensitive(children, 'contentroot');
  const buildOutputEntry = findEntryCaseInsensitive(children, 'buildoutput');
  const depotsBlock = findEntryCaseInsensitive(children, 'depots');

  const setLiveValue = setLiveEntry?.kind === 'scalar' ? setLiveEntry.value.trim() : undefined;
  const vdfDir = dirname(absPath);
  const depotRefs = [];
  if (depotsBlock?.kind === 'block') {
    for (const item of depotsBlock.children) {
      depotRefs.push({
        depotId: item.key,
        inline: item.kind === 'block',
        path: item.kind === 'scalar' ? resolve(vdfDir, item.value) : undefined,
      });
    }
  }

  return {
    path: absPath,
    ast,
    appId: appIdEntry?.kind === 'scalar' ? Number(appIdEntry.value) : undefined,
    setLive: setLiveValue,
    preview: previewEntry?.kind === 'scalar' ? previewEntry.value : undefined,
    contentRoot: contentRootEntry?.kind === 'scalar' ? resolve(vdfDir, contentRootEntry.value) : undefined,
    buildOutput: buildOutputEntry?.kind === 'scalar' ? resolve(vdfDir, buildOutputEntry.value) : undefined,
    depots: depotRefs,
  };
}

export function createPreviewVdfFromCustom({
  vdfPath,
  generatedDir,
  contentRootOverride,
  buildOutputOverride,
  descOverride,
}) {
  const info = inspectCustomVdf(vdfPath);
  const vdfDir = dirname(info.path);
  const ast = cloneAst(info.ast);
  const appBuildBlock = findEntryCaseInsensitive(ast, 'appbuild');
  let children = appBuildBlock.children;

  children = removeEntriesByKey(children, 'setlive');
  children = removeEntriesByKey(children, 'local');
  setOrReplaceScalar(children, 'Preview', '1');

  if (isNonEmptyString(descOverride)) {
    setOrReplaceScalar(children, 'Desc', descOverride.trim());
  }

  const effectiveContentRoot = isNonEmptyString(contentRootOverride)
    ? resolve(contentRootOverride)
    : info.contentRoot;
  if (effectiveContentRoot) {
    setOrReplaceScalar(children, 'ContentRoot', effectiveContentRoot);
  }

  const effectiveBuildOutput = isNonEmptyString(buildOutputOverride)
    ? resolve(buildOutputOverride)
    : (info.buildOutput ?? resolve(generatedDir, '..'));
  setOrReplaceScalar(children, 'BuildOutput', effectiveBuildOutput);

  const depotsBlock = findEntryCaseInsensitive(children, 'depots');
  const derivedDepotFiles = [];
  if (depotsBlock?.kind === 'block') {
    for (const item of depotsBlock.children) {
      if (item.kind === 'scalar') {
        const externalDepotAbs = resolve(vdfDir, item.value);
        const derivedDepotPath = rewriteDepotVdfIfExternal(externalDepotAbs, generatedDir, item.key);
        item.value = derivedDepotPath;
        derivedDepotFiles.push(derivedDepotPath);
      }
    }
  }

  appBuildBlock.children = children;
  mkdirSync(generatedDir, { recursive: true });
  mkdirSync(effectiveBuildOutput, { recursive: true });
  const appLabel = info.appId || 'custom';
  const outPath = join(generatedDir, `preview_app_build_${appLabel}.vdf`);
  writeFileSync(outPath, serializeVdfEntries(ast).join('\n') + '\n', 'utf8');

  return {
    mode: 'custom-vdf',
    appBuildVdf: outPath,
    depotVdfs: derivedDepotFiles,
    contentRoot: effectiveContentRoot,
    buildOutput: effectiveBuildOutput,
    originalVdf: info.path,
    originalSetLive: info.setLive,
  };
}

export function createUploadVdfFromCustom({
  vdfPath,
  generatedDir,
  contentRootOverride,
  buildOutputOverride,
  descOverride,
  setLiveOverride,
  allowVdfSetLive = false,
}) {
  const info = inspectCustomVdf(vdfPath);
  if (info.setLive && info.setLive.toLowerCase() === 'default') {
    throw new Error('安全拦截：手写 VDF 中包含 "SetLive" "default"，禁止自动推送到玩家默认分支。');
  }
  if (info.setLive && !allowVdfSetLive && !isNonEmptyString(setLiveOverride)) {
    throw new Error(
      `安全拦截：手写 VDF 中包含 SetLive "${info.setLive}"。如确认推送到该测试分支，请显式添加 --allow-vdf-setlive，或使用 --set-live 覆盖。`
    );
  }
  if (isNonEmptyString(setLiveOverride) && setLiveOverride.trim().toLowerCase() === 'default') {
    throw new Error('安全拦截：--set-live 禁止设置为 default。');
  }

  const vdfDir = dirname(info.path);
  const ast = cloneAst(info.ast);
  const appBuildBlock = findEntryCaseInsensitive(ast, 'appbuild');
  let children = appBuildBlock.children;

  setOrReplaceScalar(children, 'Preview', '0');
  if (isNonEmptyString(setLiveOverride)) {
    setOrReplaceScalar(children, 'SetLive', setLiveOverride.trim());
  }
  if (isNonEmptyString(descOverride)) {
    setOrReplaceScalar(children, 'Desc', descOverride.trim());
  }

  const effectiveContentRoot = isNonEmptyString(contentRootOverride)
    ? resolve(contentRootOverride)
    : info.contentRoot;
  if (effectiveContentRoot) {
    setOrReplaceScalar(children, 'ContentRoot', effectiveContentRoot);
  }

  const effectiveBuildOutput = isNonEmptyString(buildOutputOverride)
    ? resolve(buildOutputOverride)
    : (info.buildOutput ?? resolve(generatedDir, '..'));
  setOrReplaceScalar(children, 'BuildOutput', effectiveBuildOutput);

  const depotsBlock = findEntryCaseInsensitive(children, 'depots');
  const derivedDepotFiles = [];
  if (depotsBlock?.kind === 'block') {
    for (const item of depotsBlock.children) {
      if (item.kind === 'scalar') {
        const externalDepotAbs = resolve(vdfDir, item.value);
        const derivedDepotPath = rewriteDepotVdfIfExternal(externalDepotAbs, generatedDir, item.key);
        item.value = derivedDepotPath;
        derivedDepotFiles.push(derivedDepotPath);
      }
    }
  }

  appBuildBlock.children = children;
  mkdirSync(generatedDir, { recursive: true });
  mkdirSync(effectiveBuildOutput, { recursive: true });
  const appLabel = info.appId || 'custom';
  const outPath = join(generatedDir, `upload_app_build_${appLabel}.vdf`);
  writeFileSync(outPath, serializeVdfEntries(ast).join('\n') + '\n', 'utf8');

  const finalSetLive = findEntryCaseInsensitive(children, 'setlive')?.value;
  return {
    mode: 'custom-vdf',
    appBuildVdf: outPath,
    depotVdfs: derivedDepotFiles,
    contentRoot: effectiveContentRoot,
    buildOutput: effectiveBuildOutput,
    originalVdf: info.path,
    setLive: finalSetLive,
  };
}

function buildDepotEntries(depotId, depotCfg, appExclusions, projectDir, appContentRoot) {
  const entries = [
    { key: 'DepotID', kind: 'scalar', value: String(depotId) },
  ];
  if (isNonEmptyString(depotCfg.contentRoot)) {
    entries.push({ key: 'ContentRoot', kind: 'scalar', value: resolve(projectDir, depotCfg.contentRoot) });
  } else if (isNonEmptyString(appContentRoot)) {
    entries.push({ key: 'ContentRoot', kind: 'scalar', value: resolve(projectDir, appContentRoot) });
  }

  const mappings = depotCfg.fileMappings?.length
    ? depotCfg.fileMappings
    : [{
        localPath: depotCfg.localPath ?? '*',
        depotPath: depotCfg.depotPath ?? '.',
        recursive: depotCfg.recursive ?? true,
      }];

  for (const mapping of mappings) {
    const mapChildren = [
      { key: 'LocalPath', kind: 'scalar', value: mapping.localPath },
      { key: 'DepotPath', kind: 'scalar', value: mapping.depotPath },
    ];
    if (mapping.recursive !== false) {
      mapChildren.push({ key: 'Recursive', kind: 'scalar', value: '1' });
    }
    entries.push({ key: 'FileMapping', kind: 'block', children: mapChildren });
  }

  const mergedExclusions = [...new Set([...(appExclusions ?? []), ...(depotCfg.exclusions ?? [])])];
  for (const exc of mergedExclusions) {
    entries.push({ key: 'FileExclusion', kind: 'scalar', value: exc });
  }

  if (isNonEmptyString(depotCfg.installScript)) {
    entries.push({ key: 'InstallScript', kind: 'scalar', value: depotCfg.installScript });
  }

  for (const prop of depotCfg.fileProperties ?? []) {
    entries.push({
      key: 'FileProperties',
      kind: 'block',
      children: [
        { key: 'LocalPath', kind: 'scalar', value: prop.localPath },
        { key: 'Attributes', kind: 'scalar', value: prop.attributes },
      ],
    });
  }

  return [{ key: 'DepotBuild', kind: 'block', children: entries }];
}

export function generateBuildVdfs({
  projectDir,
  target,
  mode = 'preview',
  contentRootOverride,
  buildOutputOverride,
  descOverride,
  setLiveBranch,
  depotOverride,
}) {
  const buildCfg = target.build ?? {};
  const appId = target.appid;
  const effectiveContentRoot = isNonEmptyString(contentRootOverride)
    ? resolve(projectDir, contentRootOverride)
    : (isNonEmptyString(buildCfg.contentRoot) ? resolve(projectDir, buildCfg.contentRoot) : undefined);

  const defaultBuildOutput = target.buildDir
    ? join(target.buildDir, 'output')
    : join(projectDir, '.steamworks-build', String(target.key ?? appId), 'output');

  const effectiveBuildOutput = isNonEmptyString(buildOutputOverride)
    ? resolve(projectDir, buildOutputOverride)
    : (isNonEmptyString(buildCfg.buildOutput) ? resolve(projectDir, buildCfg.buildOutput) : defaultBuildOutput);

  const generatedDir = join(effectiveBuildOutput, 'generated');
  mkdirSync(generatedDir, { recursive: true });
  mkdirSync(effectiveBuildOutput, { recursive: true });

  if (depotOverride !== undefined) {
    const depNum = Number(depotOverride);
    if (!/^[1-9]\d*$/.test(String(depotOverride)) || !Number.isInteger(depNum) || depNum <= 0 || depNum > 0xffffffff) {
      throw new Error(`--depot "${depotOverride}" 必须是 1 ~ 4294967295 的正整数。`);
    }
  }

  const depotsMap = buildCfg.depots
    ? { ...buildCfg.depots }
    : (depotOverride ? { [String(depotOverride)]: {} } : null);

  if (!depotsMap || Object.keys(depotsMap).length === 0) {
    throw new Error(`App ${target.key ?? appId} 未配置 build.depots（且未提供 --depot 或 --vdf）。`);
  }

  if (mode === 'upload' && isNonEmptyString(setLiveBranch) && setLiveBranch.trim().toLowerCase() === 'default') {
    throw new Error('安全拦截：--set-live 禁止设置为 default。');
  }

  const depotVdfs = [];
  const depotMappingsInApp = [];

  for (const [depotId, depotCfg] of Object.entries(depotsMap)) {
    if (isNonEmptyString(depotCfg.vdf)) {
      const derived = rewriteDepotVdfIfExternal(resolve(projectDir, depotCfg.vdf), generatedDir, depotId);
      depotVdfs.push(derived);
      depotMappingsInApp.push({ key: depotId, kind: 'scalar', value: derived });
      continue;
    }
    if (!effectiveContentRoot && !isNonEmptyString(depotCfg.contentRoot)) {
      throw new Error(`App ${target.key ?? appId} 的 Depot ${depotId} 缺少 contentRoot（请配置 build.contentRoot 或传入 --content-root）。`);
    }
    const depotAst = buildDepotEntries(depotId, depotCfg, buildCfg.exclusions, projectDir, effectiveContentRoot);
    const depotOutPath = join(generatedDir, `depot_build_${depotId}.vdf`);
    writeFileSync(depotOutPath, serializeVdfEntries(depotAst).join('\n') + '\n', 'utf8');
    depotVdfs.push(depotOutPath);
    depotMappingsInApp.push({ key: depotId, kind: 'scalar', value: depotOutPath });
  }

  const desc = isNonEmptyString(descOverride)
    ? descOverride.trim()
    : (isNonEmptyString(buildCfg.desc) ? buildCfg.desc.trim() : `${target.key ?? appId} ${mode} build`);

  const appChildren = [
    { key: 'AppID', kind: 'scalar', value: String(appId) },
    { key: 'Desc', kind: 'scalar', value: desc },
    { key: 'Preview', kind: 'scalar', value: mode === 'preview' ? '1' : '0' },
  ];

  if (mode === 'upload' && isNonEmptyString(setLiveBranch)) {
    appChildren.push({ key: 'SetLive', kind: 'scalar', value: setLiveBranch.trim() });
  }
  if (effectiveContentRoot) {
    appChildren.push({ key: 'ContentRoot', kind: 'scalar', value: effectiveContentRoot });
  }
  appChildren.push({ key: 'BuildOutput', kind: 'scalar', value: effectiveBuildOutput });
  appChildren.push({ key: 'Depots', kind: 'block', children: depotMappingsInApp });

  const appOutPath = join(generatedDir, `${mode}_app_build_${appId}.vdf`);
  writeFileSync(appOutPath, serializeVdfEntries([{ key: 'AppBuild', kind: 'block', children: appChildren }]).join('\n') + '\n', 'utf8');

  return {
    mode: 'generated',
    appBuildVdf: appOutPath,
    depotVdfs,
    contentRoot: effectiveContentRoot,
    buildOutput: effectiveBuildOutput,
    setLive: mode === 'upload' && isNonEmptyString(setLiveBranch) ? setLiveBranch.trim() : undefined,
  };
}

export function parseSteamCmdOutput(rawOutput) {
  const text = String(rawOutput || '');
  const buildIdMatch = text.match(/BuildID\s+(\d+)/i);
  const buildId = buildIdMatch ? Number(buildIdMatch[1]) : null;
  const manifestIds = {};
  for (const match of text.matchAll(/Depot\s+(\d+)\s*,\s*manifest\s+(\d+)/gi)) {
    manifestIds[match[1]] = match[2];
  }
  const authErrorPatterns = [
    /Cached credentials not found/i,
    /FAILED\s*\(?login/i,
    /Two-factor/i,
    /Steam Guard/i,
    /Invalid Password/i,
    /password:/i,
    /Enter the current code/i,
    /Account Logon Denied/i,
  ];
  const authRequired = authErrorPatterns.some((pattern) => pattern.test(text));
  const success = !authRequired && (/Successfully finished app build/i.test(text) || buildId !== null);
  return {
    success,
    buildId,
    manifestIds: Object.keys(manifestIds).length > 0 ? manifestIds : undefined,
    authRequired,
  };
}

const MAX_INSPECT_ENTRIES = 50000;
const MAX_ARTIFACT_SAMPLES = 20;
const DEBUG_DIR_PATTERN = /(?:_BurstDebugInformation_DoNotShip|_BackUpThisFolder_ButDontShipItWithYourGame)$/i;
const DEBUG_FILE_PATTERN = /\.(?:pdb|ilk)$/i;

function normalizeRelPath(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function globToRegex(rawPattern) {
  const norm = normalizeRelPath(rawPattern).trim();
  if (!norm) return null;
  const escaped = norm.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  if (!norm.includes('/')) {
    return new RegExp(`(?:^|/)${escaped}$`, 'i');
  }
  return new RegExp(`^${escaped}$`, 'i');
}

function isExcludedRelPath(relPath, compiledPatterns) {
  const norm = normalizeRelPath(relPath);
  return compiledPatterns.some((re) => re.test(norm));
}

function collectTargetExclusions(target) {
  const result = [...(target?.build?.exclusions ?? [])];
  if (target?.build?.depots) {
    for (const depotCfg of Object.values(target.build.depots)) {
      if (Array.isArray(depotCfg?.exclusions)) {
        result.push(...depotCfg.exclusions);
      }
    }
  }
  return [...new Set(result)];
}

function collectVdfExclusions(vdfPaths = []) {
  const result = [];
  for (const vdfPath of vdfPaths) {
    if (!isFileSafe(vdfPath)) continue;
    try {
      const ast = parseVdfAst(readFileSync(vdfPath, 'utf8'));
      const rootBlock = findEntryCaseInsensitive(ast, 'depotbuild') ?? ast[0];
      if (rootBlock?.kind === 'block') {
        for (const item of rootBlock.children) {
          if (item.kind === 'scalar' && item.key.toLowerCase() === 'fileexclusion' && isNonEmptyString(item.value)) {
            result.push(item.value.trim());
          }
        }
      }
    } catch {
      // 忽略解析异常，保持主流程不被预检阻断
    }
  }
  return [...new Set(result)];
}

export function inspectContentRoot(dirPath, exclusions = []) {
  if (!isDirSafe(dirPath)) return null;
  const compiledExclusions = exclusions.map(globToRegex).filter(Boolean);
  let fileCount = 0;
  let totalBytes = 0;
  let scannedNodes = 0;
  let truncated = false;
  let detectedDebugArtifactCount = 0;
  let uncoveredDebugArtifactCount = 0;
  const detectedDebugArtifacts = [];
  const uncoveredDebugArtifacts = [];

  function recordArtifact(relCheckPath, displayPath) {
    detectedDebugArtifactCount += 1;
    if (detectedDebugArtifacts.length < MAX_ARTIFACT_SAMPLES) {
      detectedDebugArtifacts.push(displayPath);
    }
    if (!isExcludedRelPath(relCheckPath, compiledExclusions)) {
      uncoveredDebugArtifactCount += 1;
      if (uncoveredDebugArtifacts.length < MAX_ARTIFACT_SAMPLES) {
        uncoveredDebugArtifacts.push(displayPath);
      }
    }
  }

  function walk(absDir, relPrefix, insideDebugDir) {
    if (truncated) return;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (scannedNodes >= MAX_INSPECT_ENTRIES) {
        truncated = true;
        return;
      }
      scannedNodes += 1;
      if (entry.isSymbolicLink()) continue;
      const absChild = join(absDir, entry.name);
      const relChild = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        const isDebugDir = !insideDebugDir && DEBUG_DIR_PATTERN.test(entry.name);
        if (isDebugDir) {
          recordArtifact(`${relChild}/_`, `${relChild}/`);
        }
        walk(absChild, relChild, insideDebugDir || isDebugDir);
        continue;
      }

      if (entry.isFile()) {
        fileCount += 1;
        try {
          totalBytes += lstatSync(absChild).size;
        } catch {
          // 忽略单文件 stat 错误
        }
        if (!insideDebugDir && DEBUG_FILE_PATTERN.test(entry.name)) {
          recordArtifact(relChild, relChild);
        }
      }
    }
  }

  walk(dirPath, '', false);

  return {
    fileCount,
    totalBytes,
    mib: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    mb: Number((totalBytes / 1_000_000).toFixed(2)),
    truncated,
    detectedDebugArtifactCount,
    detectedDebugArtifacts,
    uncoveredDebugArtifactCount,
    uncoveredDebugArtifacts,
  };
}

function buildContentWarnings(inspection) {
  if (!inspection || inspection.uncoveredDebugArtifactCount === 0) return [];
  const sample = inspection.uncoveredDebugArtifacts.slice(0, 5).join(', ');
  const suffix = inspection.uncoveredDebugArtifactCount > 5
    ? ` 等共 ${inspection.uncoveredDebugArtifactCount} 项`
    : '';
  return [
    `检测到未被 exclusions 覆盖的调试/备份残留：${sample}${suffix}。建议在 steamworks.json 的 exclusions 中排除。`,
  ];
}

function listDirectoryNonEmpty(dirPath) {
  if (!isDirSafe(dirPath)) return { exists: false, empty: true, count: 0 };
  try {
    const entries = readdirSync(dirPath);
    return { exists: true, empty: entries.length === 0, count: entries.length };
  } catch {
    return { exists: true, empty: true, count: 0 };
  }
}

function buildMissingSteamCmdGuide() {
  return [
    '未在本机找到 steamcmd。请勿将 Valve SDK 二进制提交到项目 Git，可按以下步骤配置：',
    '1. 从 Steamworks 后台或本机已有压缩包（如 steamworks_sdk_165.zip）解压到非项目 Git 目录（例如 C:\\Tools\\steamworks_sdk 或 ~/steamworks_sdk）。',
    '2. 通过以下任一方式指定路径：',
    '   - 命令行传入：--steamcmd "C:\\Tools\\steamworks_sdk"',
    '   - 环境变量：STEAMWORKS_SDK_DIR 或 STEAMCMD_PATH',
    '   - 本机配置 ~/.steamworks-skills/local.json：{"steamworksSdkDir":"C:\\\\Tools\\\\steamworks_sdk","buildAccount":"你的构建账号"}',
  ].join('\n');
}

export function resolveTimeoutSeconds(rawTimeout, command) {
  if (rawTimeout === undefined) {
    return command === 'preview' ? 120 : 1800;
  }
  const text = String(rawTimeout).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`--timeout "${rawTimeout}" 必须是非负整数（秒），例如 120 或 0（不限时）。`);
  }
  return Number(text);
}

function executeSteamCmd({ spawnFn, steamcmdPath, account, appBuildVdf, timeoutSec }) {
  const args = ['+login', account, '+run_app_build', appBuildVdf, '+quit'];
  const spawnOpts = {
    cwd: dirname(steamcmdPath),
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    shell: false,
  };
  if (timeoutSec > 0) {
    spawnOpts.timeout = timeoutSec * 1000;
  }
  const proc = spawnFn(steamcmdPath, args, spawnOpts);
  const timedOut = proc.error?.code === 'ETIMEDOUT';
  const combinedOutput = `${proc.stdout ?? ''}\n${proc.stderr ?? ''}`.trim();
  const parsed = parseSteamCmdOutput(combinedOutput);
  const manualCommand = `"${steamcmdPath}" +login ${account} +run_app_build "${appBuildVdf}" +quit`;
  return {
    proc,
    timedOut,
    combinedOutput,
    parsed,
    manualCommand,
    loginCommand: `"${steamcmdPath}" +login ${account}`,
    exitCode: proc.status ?? 1,
  };
}

function resolveTarget(resolved, appOption) {
  if (resolved.targets.length === 0) {
    throw new Error('未解析到任何目标 App。');
  }
  if (resolved.targets.length > 1) {
    throw new Error(`检测到多个 App（${resolved.targets.map((t) => t.key ?? t.appid).join('、')}），请使用 --app 指定单个目标 App。`);
  }
  const target = resolved.targets[0];
  if (appOption && !target) {
    throw new Error(`找不到目标 App：${appOption}`);
  }
  return target;
}

export function runSteamPipe({
  command,
  project,
  config,
  app,
  steamcmd,
  user,
  vdf,
  contentRoot,
  buildOutput,
  desc,
  depot,
  noExec = false,
  execute = false,
  setLive,
  useConfiguredBranch = false,
  allowVdfSetLive = false,
  timeout,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  arch = process.arch,
  spawnFn = spawnSync,
} = {}) {
  if (!['doctor', 'preview', 'upload'].includes(command)) {
    throw new Error(`未知子命令 "${command}"。\n\n${usage}`);
  }

  if (isNonEmptyString(setLive) && setLive.trim().toLowerCase() === 'default') {
    throw new Error('安全拦截：--set-live 禁止设置为 default。');
  }
  if (command !== 'upload' && isNonEmptyString(setLive)) {
    throw new Error('安全拦截：--set-live 仅允许在 upload --execute 子命令下使用。');
  }
  if (command !== 'upload' && useConfiguredBranch) {
    throw new Error('安全拦截：--use-configured-branch 仅允许在 upload --execute 子命令下使用。');
  }
  if (isNonEmptyString(setLive) && useConfiguredBranch) {
    throw new Error('参数冲突：--use-configured-branch 与 --set-live 不能同时使用。');
  }
  if (command === 'upload' && !execute) {
    throw new Error('安全拦截：upload 必须显式传入 --execute。请先运行 preview 预演并经用户确认后再执行真实上传。');
  }

  const timeoutSec = command === 'doctor' ? undefined : resolveTimeoutSeconds(timeout, command);
  const localCfgResult = loadLocalConfig({ env, homeDir });
  const appTokens = isNonEmptyString(app) ? [app.trim()] : undefined;
  const resolved = resolveApps({ project, config, apps: appTokens });

  const steamcmdInfo = (() => {
    try {
      return locateSteamCmd({
        cliSteamcmd: steamcmd,
        env,
        localConfig: localCfgResult.data,
        homeDir,
        platform,
        arch,
      });
    } catch (error) {
      if (command === 'doctor') {
        return { found: false, path: null, source: null, error: error.message, checked: [] };
      }
      throw error;
    }
  })();

  if (command === 'doctor') {
    const appChecks = resolved.targets.map((target) => {
      const customVdfPath = isNonEmptyString(vdf)
        ? resolve(resolved.project, vdf)
        : (isNonEmptyString(target.build?.vdf) ? resolve(resolved.project, target.build.vdf) : null);
      const effectiveContentRoot = isNonEmptyString(contentRoot)
        ? resolve(resolved.project, contentRoot)
        : (isNonEmptyString(target.build?.contentRoot) ? resolve(resolved.project, target.build.contentRoot) : null);
      const accountInfo = resolveBuildAccount({ cliUser: user, env, target, localConfig: localCfgResult.data });
      const contentDirState = effectiveContentRoot ? listDirectoryNonEmpty(effectiveContentRoot) : null;
      const vdfState = customVdfPath ? { path: customVdfPath, exists: isFileSafe(customVdfPath) } : null;
      const depotsConfigured = Boolean(target.build?.depots && Object.keys(target.build.depots).length > 0);
      const buildMode = customVdfPath ? 'custom-vdf' : (depotsConfigured ? 'generated' : 'unconfigured');
      const contentRootMode = effectiveContentRoot
        ? (customVdfPath ? 'custom-vdf' : 'configured')
        : (customVdfPath ? 'custom-vdf' : ((depotsConfigured || depot) ? 'runtime' : 'unconfigured'));

      let exclusions = collectTargetExclusions(target);
      if (customVdfPath && vdfState?.exists) {
        try {
          const customInfo = inspectCustomVdf(customVdfPath);
          const externalDepotPaths = customInfo.depots.filter((d) => !d.inline && d.path).map((d) => d.path);
          exclusions = [...new Set([...exclusions, ...collectVdfExclusions(externalDepotPaths)])];
        } catch {
          // 手写 VDF 解析异常时交由后续 preview 阶段报错，此处不影响 doctor 汇总
        }
      }

      const contentInspection = (effectiveContentRoot && contentDirState?.exists && !contentDirState.empty)
        ? inspectContentRoot(effectiveContentRoot, exclusions)
        : null;

      const issues = [];
      if (!steamcmdInfo.found) issues.push('未定位到 steamcmd');
      if (!customVdfPath && !depotsConfigured && !depot) issues.push('未配置 build.depots 或手写 VDF');
      if (vdfState && !vdfState.exists) issues.push(`手写 VDF 不存在: ${vdfState.path}`);
      if (effectiveContentRoot && (!contentDirState.exists || contentDirState.empty)) {
        issues.push(`contentRoot 不存在或为空: ${effectiveContentRoot}`);
      }
      if (!accountInfo.account) issues.push('未指定构建账号名（--user / STEAM_BUILD_USER / local.json / build.account）');

      const warnings = [];
      if (contentRootMode === 'runtime') {
        warnings.push('未配置固定 contentRoot：执行 preview/upload 时必须显式传入 --content-root <目录>');
      }
      warnings.push(...buildContentWarnings(contentInspection));

      const appPartner = target.partner ?? resolved.partner ?? null;
      const configuredBranch = target.build?.branch ?? null;

      return {
        app: target.key ?? String(target.appid),
        appid: target.appid,
        ...(appPartner ? { partner: appPartner } : {}),
        buildMode,
        contentRootMode,
        configuredBranch,
        account: accountInfo,
        contentRoot: effectiveContentRoot,
        contentDirState,
        contentInspection,
        vdfState,
        depots: depotsConfigured ? Object.keys(target.build.depots) : [],
        ready: issues.length === 0,
        issues,
        warnings,
      };
    });

    const overallReady = steamcmdInfo.found && appChecks.every((item) => item.ready);
    return {
      command: 'doctor',
      ready: overallReady,
      project: resolved.project,
      config: resolved.config,
      ...(resolved.partner ? { partner: resolved.partner } : {}),
      localConfig: { path: localCfgResult.path, exists: localCfgResult.exists },
      steamcmd: steamcmdInfo,
      apps: appChecks,
      guidance: steamcmdInfo.found ? undefined : buildMissingSteamCmdGuide(),
    };
  }

  const target = resolveTarget(resolved, app);
  const effectiveCustomVdf = isNonEmptyString(vdf)
    ? resolve(resolved.project, vdf)
    : (isNonEmptyString(target.build?.vdf) ? resolve(resolved.project, target.build.vdf) : null);

  if (command === 'preview') {
    const generatedDir = isNonEmptyString(buildOutput)
      ? join(resolve(resolved.project, buildOutput), 'generated')
      : (isNonEmptyString(target.build?.buildOutput)
        ? join(resolve(resolved.project, target.build.buildOutput), 'generated')
        : (target.buildDir
          ? join(target.buildDir, 'output', 'generated')
          : join(resolved.project, '.steamworks-build', String(target.key ?? target.appid), 'output', 'generated')));

    const prep = effectiveCustomVdf
      ? createPreviewVdfFromCustom({
          vdfPath: effectiveCustomVdf,
          generatedDir,
          contentRootOverride: isNonEmptyString(contentRoot) ? resolve(resolved.project, contentRoot) : undefined,
          buildOutputOverride: isNonEmptyString(buildOutput) ? resolve(resolved.project, buildOutput) : undefined,
          descOverride: desc,
        })
      : generateBuildVdfs({
          projectDir: resolved.project,
          target,
          mode: 'preview',
          contentRootOverride: contentRoot,
          buildOutputOverride: buildOutput,
          descOverride: desc,
          depotOverride: depot,
        });

    const exclusionsForInspection = effectiveCustomVdf
      ? collectVdfExclusions(prep.depotVdfs)
      : collectTargetExclusions(target);
    const contentInspection = prep.contentRoot
      ? inspectContentRoot(prep.contentRoot, exclusionsForInspection)
      : null;
    const warnings = buildContentWarnings(contentInspection);
    const previewExtras = {
      ...(contentInspection ? { contentInspection } : {}),
      ...(warnings.length ? { warnings } : {}),
    };

    if (noExec) {
      return {
        command: 'preview',
        executed: false,
        appid: target.appid,
        app: target.key ?? String(target.appid),
        ...prep,
        ...previewExtras,
      };
    }

    if (!steamcmdInfo.found) {
      throw new Error(buildMissingSteamCmdGuide());
    }
    const accountInfo = resolveBuildAccount({ cliUser: user, env, target, localConfig: localCfgResult.data });
    if (!accountInfo.account) {
      throw new Error('缺少 SteamPipe 构建账号名：请传入 --user <账号> 或配置 STEAM_BUILD_USER / ~/.steamworks-skills/local.json。');
    }

    const execRes = executeSteamCmd({
      spawnFn,
      steamcmdPath: steamcmdInfo.path,
      account: accountInfo.account,
      appBuildVdf: prep.appBuildVdf,
      timeoutSec,
    });

    if (execRes.timedOut) {
      return {
        command: 'preview',
        executed: true,
        success: false,
        timedOut: true,
        timeoutSec,
        authRequired: false,
        appid: target.appid,
        app: target.key ?? String(target.appid),
        account: accountInfo.account,
        steamcmdPath: steamcmdInfo.path,
        manualCommand: execRes.manualCommand,
        exitCode: execRes.exitCode,
        output: execRes.combinedOutput,
        ...prep,
        ...previewExtras,
      };
    }

    if (execRes.parsed.authRequired) {
      return {
        command: 'preview',
        executed: true,
        success: false,
        timedOut: false,
        authRequired: true,
        appid: target.appid,
        app: target.key ?? String(target.appid),
        account: accountInfo.account,
        steamcmdPath: steamcmdInfo.path,
        loginCommand: execRes.loginCommand,
        exitCode: execRes.exitCode,
        output: execRes.combinedOutput,
        ...prep,
        ...previewExtras,
      };
    }

    const ok = execRes.exitCode === 0;
    return {
      command: 'preview',
      executed: true,
      success: ok,
      timedOut: false,
      timeoutSec,
      authRequired: false,
      appid: target.appid,
      app: target.key ?? String(target.appid),
      account: accountInfo.account,
      steamcmdPath: steamcmdInfo.path,
      exitCode: execRes.exitCode,
      output: execRes.combinedOutput,
      ...prep,
      ...previewExtras,
    };
  }

  // command === 'upload'
  let effectiveSetLive = setLive;
  if (useConfiguredBranch) {
    const configuredBranch = target.build?.branch;
    if (!isNonEmptyString(configuredBranch)) {
      throw new Error(`App ${target.key ?? target.appid} 未在配置中设置 build.branch，无法使用 --use-configured-branch。`);
    }
    if (configuredBranch.trim().toLowerCase() === 'default') {
      throw new Error('安全拦截：配置中的 build.branch 禁止设为 default。');
    }
    effectiveSetLive = configuredBranch.trim();
  }

  if (!steamcmdInfo.found) {
    throw new Error(buildMissingSteamCmdGuide());
  }
  const accountInfo = resolveBuildAccount({ cliUser: user, env, target, localConfig: localCfgResult.data });
  if (!accountInfo.account) {
    throw new Error('缺少 SteamPipe 构建账号名：请传入 --user <账号> 或配置 STEAM_BUILD_USER / ~/.steamworks-skills/local.json。');
  }

  const generatedDir = isNonEmptyString(buildOutput)
    ? join(resolve(resolved.project, buildOutput), 'generated')
    : (isNonEmptyString(target.build?.buildOutput)
      ? join(resolve(resolved.project, target.build.buildOutput), 'generated')
      : (target.buildDir
        ? join(target.buildDir, 'output', 'generated')
        : join(resolved.project, '.steamworks-build', String(target.key ?? target.appid), 'output', 'generated')));

  const prep = effectiveCustomVdf
    ? createUploadVdfFromCustom({
        vdfPath: effectiveCustomVdf,
        generatedDir,
        contentRootOverride: isNonEmptyString(contentRoot) ? resolve(resolved.project, contentRoot) : undefined,
        buildOutputOverride: isNonEmptyString(buildOutput) ? resolve(resolved.project, buildOutput) : undefined,
        descOverride: desc,
        setLiveOverride: effectiveSetLive,
        allowVdfSetLive,
      })
    : generateBuildVdfs({
        projectDir: resolved.project,
        target,
        mode: 'upload',
        contentRootOverride: contentRoot,
        buildOutputOverride: buildOutput,
        descOverride: desc,
        setLiveBranch: effectiveSetLive,
        depotOverride: depot,
      });

  const execRes = executeSteamCmd({
    spawnFn,
    steamcmdPath: steamcmdInfo.path,
    account: accountInfo.account,
    appBuildVdf: prep.appBuildVdf,
    timeoutSec,
  });
  const ok = !execRes.timedOut && execRes.exitCode === 0 && execRes.parsed.success;

  return {
    command: 'upload',
    executed: true,
    success: ok,
    timedOut: execRes.timedOut,
    timeoutSec,
    authRequired: execRes.parsed.authRequired,
    buildId: execRes.parsed.buildId,
    ...(execRes.parsed.manifestIds ? { manifestIds: execRes.parsed.manifestIds } : {}),
    appid: target.appid,
    app: target.key ?? String(target.appid),
    account: accountInfo.account,
    steamcmdPath: steamcmdInfo.path,
    loginCommand: execRes.parsed.authRequired ? execRes.loginCommand : undefined,
    manualCommand: execRes.timedOut ? execRes.manualCommand : undefined,
    verifyUrl: `https://partner.steamgames.com/apps/builds/${target.appid}`,
    landingUrl: `https://partner.steamgames.com/apps/landing/${target.appid}`,
    exitCode: execRes.exitCode,
    output: execRes.combinedOutput,
    ...prep,
  };
}

function formatPartnerLabel(partner) {
  if (!partner) return null;
  const parts = [];
  if (partner.name) parts.push(partner.name);
  if (partner.id !== undefined) parts.push(`PartnerID ${partner.id}`);
  return parts.join(' / ');
}

function formatHumanReport(result) {
  if (result.command === 'doctor') {
    const lines = [
      `=== SteamPipe 环境体检 (${result.ready ? '就绪' : '存在缺失项'}) ===`,
      `项目根目录: ${result.project}`,
      `配置文件: ${result.config ?? '(无，使用命令行参数)'}`,
    ];
    const topPartner = formatPartnerLabel(result.partner);
    if (topPartner) lines.push(`所属机构: ${topPartner}`);
    lines.push(
      `本机配置: ${result.localConfig.path}${result.localConfig.exists ? ' (已加载)' : ' (未创建)'}`,
      `steamcmd: ${result.steamcmd.found ? `${result.steamcmd.path} [${result.steamcmd.source}]` : '未找到'}`,
    );
    for (const item of result.apps) {
      lines.push(`\n[App ${item.app} | AppID ${item.appid}] 模式=${item.buildMode} 就绪=${item.ready ? '是' : '否'}`);
      const itemPartner = formatPartnerLabel(item.partner);
      if (itemPartner && itemPartner !== topPartner) {
        lines.push(`  所属机构: ${itemPartner}`);
      }
      lines.push(`  构建账号: ${item.account.account ? `${item.account.account} (${item.account.source})` : '未配置'}`);
      if (item.contentRoot) {
        lines.push(`  内容目录: ${item.contentRoot}`);
      } else if (item.contentRootMode === 'runtime') {
        lines.push('  内容目录: (未固定，运行时需传 --content-root)');
      }
      if (item.contentInspection) {
        const ci = item.contentInspection;
        lines.push(`  产物预检: ${ci.fileCount} 文件 / ${ci.mib} MiB (${ci.mb} MB)${ci.truncated ? ' [扫描已截断]' : ''}`);
      }
      if (item.depots.length) lines.push(`  Depots: ${item.depots.join(', ')}`);
      if (item.configuredBranch) {
        lines.push(`  预设测试分支: ${item.configuredBranch}（仅作参考；上传需显式传 --set-live 或 --use-configured-branch）`);
      }
      if (item.issues.length) lines.push(`  待处理项: ${item.issues.join('；')}`);
      if (item.warnings?.length) lines.push(`  注意事项: ${item.warnings.join('；')}`);
    }
    if (result.guidance) lines.push(`\n${result.guidance}`);
    return lines.join('\n');
  }

  if (result.command === 'preview') {
    const lines = [
      `=== SteamPipe Preview 预演 (${result.executed ? (result.success ? '通过' : '失败') : '仅生成 VDF'}) ===`,
      `App: ${result.app} (${result.appid}) | 模式: ${result.mode}`,
      `App VDF: ${result.appBuildVdf}`,
      `Depot VDFs: ${result.depotVdfs.length ? result.depotVdfs.join(', ') : '(内联或无)'}`,
      `BuildOutput: ${result.buildOutput}`,
    ];
    if (result.contentInspection) {
      const ci = result.contentInspection;
      lines.push(`产物预检: ${ci.fileCount} 文件 / ${ci.mib} MiB (${ci.mb} MB)${ci.truncated ? ' [扫描已截断]' : ''}`);
    }
    if (result.warnings?.length) {
      lines.push(`注意事项: ${result.warnings.join('；')}`);
    }
    if (result.timedOut) {
      lines.push(`\nsteamcmd 执行超过 ${result.timeoutSec} 秒已超时中止。请检查网络/代理连接、适当调大 --timeout，或直接复制以下命令到本机桌面终端运行：\n  ${result.manualCommand}`);
    } else if (result.authRequired) {
      lines.push(`\n需要本地交互登录 / Steam Guard 验证，请在本地终端运行：\n  ${result.loginCommand}`);
    }
    return lines.join('\n');
  }

  const lines = [
    `=== SteamPipe 构建上传 (${result.success ? '成功' : '失败'}) ===`,
    `App: ${result.app} (${result.appid}) | BuildID: ${result.buildId ?? '未提取'} | 分支: ${result.setLive ?? '未自动上线 (仅上传构建)'}`,
    `App VDF: ${result.appBuildVdf}`,
    `BuildOutput: ${result.buildOutput}`,
  ];
  if (result.manifestIds) {
    const manifestText = Object.entries(result.manifestIds).map(([d, m]) => `${d}=${m}`).join(', ');
    lines.push(`Manifest GID: ${manifestText}`);
  }
  if (result.timedOut) {
    lines.push(`\nsteamcmd 执行超过 ${result.timeoutSec} 秒已超时中止。请检查网络/代理连接、适当调大 --timeout（如 --timeout 3600 或 0），或直接复制以下命令到本机桌面终端运行：\n  ${result.manualCommand}`);
  } else if (result.authRequired) {
    lines.push(`\n需要本地交互登录 / Steam Guard 验证，请在本地终端运行：\n  ${result.loginCommand}`);
  } else if (result.success) {
    lines.push(`请前往后台核对 BuildID 与 #BuildChecklist：\n  ${result.verifyUrl}\n  ${result.landingUrl}`);
  }
  return lines.join('\n');
}

export function parseCliArgs(argv) {
  for (const token of argv) {
    const flagName = token.split('=')[0].toLowerCase();
    if (forbiddenCliFlags.has(flagName)) {
      throw new Error(`安全拦截：禁止通过命令行参数 (${flagName}) 传递密码或令牌，请使用 steamcmd 本地交互登录缓存。`);
    }
  }
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      config: { type: 'string' },
      app: { type: 'string' },
      steamcmd: { type: 'string' },
      user: { type: 'string' },
      vdf: { type: 'string' },
      'content-root': { type: 'string' },
      'build-output': { type: 'string' },
      desc: { type: 'string' },
      depot: { type: 'string' },
      'no-exec': { type: 'boolean' },
      execute: { type: 'boolean' },
      'set-live': { type: 'string' },
      'use-configured-branch': { type: 'boolean' },
      'allow-vdf-setlive': { type: 'boolean' },
      timeout: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.timeout !== undefined) {
    resolveTimeoutSeconds(values.timeout, positionals[0] || 'preview');
  }
  return { values, positionals };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  const entryPath = resolve(process.argv[1]);
  return process.platform === 'win32'
    ? selfPath.toLowerCase() === entryPath.toLowerCase()
    : selfPath === entryPath;
}

if (isMainModule()) {
  try {
    const { values, positionals } = parseCliArgs(process.argv.slice(2));
    if (values.help || (positionals.length === 0 && !values.project)) {
      console.log(usage);
    } else {
      const command = positionals[0];
      if (!command) throw new Error(usage);
      const result = runSteamPipe({
        command,
        project: values.project,
        config: values.config,
        app: values.app,
        steamcmd: values.steamcmd,
        user: values.user,
        vdf: values.vdf,
        contentRoot: values['content-root'],
        buildOutput: values['build-output'],
        desc: values.desc,
        depot: values.depot,
        noExec: Boolean(values['no-exec']),
        execute: Boolean(values.execute),
        setLive: values['set-live'],
        useConfiguredBranch: Boolean(values['use-configured-branch']),
        allowVdfSetLive: Boolean(values['allow-vdf-setlive']),
        timeout: values.timeout,
      });

      if (values.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(formatHumanReport(result));
      }

      if ((command === 'preview' || command === 'upload') && result.executed && !result.success) {
        process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

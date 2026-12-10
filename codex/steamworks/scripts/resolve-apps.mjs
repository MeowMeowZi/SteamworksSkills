import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isAppId = (value) => Number.isInteger(value) && value > 0 && value <= 0xffffffff;
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const sensitiveFieldPattern = /pass(word|wd)?|secret|token|guard|cookie|credential/i;
const usage = '用法：node resolve-apps.mjs --project <项目根目录> [--config <配置文件>] [--app <别名或 App ID>]…';

function assertNoSensitiveKeys(obj, pathPrefix) {
  for (const key of Object.keys(obj)) {
    if (sensitiveFieldPattern.test(key)) {
      throw new Error(`安全拦截：${pathPrefix}.${key} 禁止配置密码、令牌或敏感凭据字段。`);
    }
  }
}

function assertAllowedKeys(obj, allowed, pathPrefix) {
  assertNoSensitiveKeys(obj, pathPrefix);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`${pathPrefix} 包含不支持的字段：${key}。`);
    }
  }
}

function parseStringArray(value, pathPrefix) {
  if (!Array.isArray(value)) {
    throw new Error(`${pathPrefix} 必须是字符串数组。`);
  }
  return value.map((item, idx) => {
    if (!isNonEmptyString(item)) {
      throw new Error(`${pathPrefix}[${idx}] 需要非空文本。`);
    }
    return item;
  });
}

function parseDepotConfig(depotIdKey, rawDepot, pathPrefix) {
  if (!/^[1-9]\d*$/.test(depotIdKey) || !isAppId(Number(depotIdKey))) {
    throw new Error(`${pathPrefix} 的 Depot ID "${depotIdKey}" 必须是 1 ~ 4294967295 的正整数字符串。`);
  }
  if (!isMap(rawDepot)) {
    throw new Error(`${pathPrefix}.${depotIdKey} 必须是对象。`);
  }
  const depotPath = `${pathPrefix}.${depotIdKey}`;
  const allowedDepotKeys = new Set([
    'label',
    'contentRoot',
    'localPath',
    'depotPath',
    'recursive',
    'fileMappings',
    'exclusions',
    'installScript',
    'fileProperties',
    'vdf',
  ]);
  assertAllowedKeys(rawDepot, allowedDepotKeys, depotPath);

  const parsed = {};
  for (const field of ['label', 'contentRoot', 'localPath', 'depotPath', 'installScript', 'vdf']) {
    if (rawDepot[field] !== undefined) {
      if (!isNonEmptyString(rawDepot[field])) {
        throw new Error(`${depotPath}.${field} 需要非空文本。`);
      }
      parsed[field] = rawDepot[field];
    }
  }
  if (rawDepot.recursive !== undefined) {
    if (typeof rawDepot.recursive !== 'boolean') {
      throw new Error(`${depotPath}.recursive 必须是布尔值。`);
    }
    parsed.recursive = rawDepot.recursive;
  }
  if (rawDepot.fileMappings !== undefined) {
    if (!Array.isArray(rawDepot.fileMappings) || rawDepot.fileMappings.length === 0) {
      throw new Error(`${depotPath}.fileMappings 必须是非空数组。`);
    }
    const allowedMappingKeys = new Set(['localPath', 'depotPath', 'recursive']);
    parsed.fileMappings = rawDepot.fileMappings.map((item, idx) => {
      const itemPath = `${depotPath}.fileMappings[${idx}]`;
      if (!isMap(item)) {
        throw new Error(`${itemPath} 必须是对象。`);
      }
      assertAllowedKeys(item, allowedMappingKeys, itemPath);
      if (!isNonEmptyString(item.localPath) || !isNonEmptyString(item.depotPath)) {
        throw new Error(`${itemPath} 需要非空 localPath 与 depotPath。`);
      }
      const mapping = { localPath: item.localPath, depotPath: item.depotPath };
      if (item.recursive !== undefined) {
        if (typeof item.recursive !== 'boolean') {
          throw new Error(`${itemPath}.recursive 必须是布尔值。`);
        }
        mapping.recursive = item.recursive;
      }
      return mapping;
    });
  }
  if (rawDepot.exclusions !== undefined) {
    parsed.exclusions = parseStringArray(rawDepot.exclusions, `${depotPath}.exclusions`);
  }
  if (rawDepot.fileProperties !== undefined) {
    if (!Array.isArray(rawDepot.fileProperties)) {
      throw new Error(`${depotPath}.fileProperties 必须是数组。`);
    }
    const allowedPropKeys = new Set(['localPath', 'attributes']);
    parsed.fileProperties = rawDepot.fileProperties.map((item, idx) => {
      const itemPath = `${depotPath}.fileProperties[${idx}]`;
      if (!isMap(item)) {
        throw new Error(`${itemPath} 必须是对象。`);
      }
      assertAllowedKeys(item, allowedPropKeys, itemPath);
      if (!isNonEmptyString(item.localPath) || !isNonEmptyString(item.attributes)) {
        throw new Error(`${itemPath} 需要非空 localPath 与 attributes。`);
      }
      return { localPath: item.localPath, attributes: item.attributes };
    });
  }
  return parsed;
}

export function parsePartnerConfig(rawPartner, pathPrefix) {
  if (!isMap(rawPartner) || Object.keys(rawPartner).length === 0) {
    throw new Error(`${pathPrefix} 必须是非空对象（至少包含 id 或 name）。`);
  }
  assertAllowedKeys(rawPartner, new Set(['id', 'name']), pathPrefix);
  const parsed = {};
  if (rawPartner.id !== undefined) {
    if (!isAppId(rawPartner.id)) {
      throw new Error(`${pathPrefix}.id 必须是 1 ~ 4294967295 的正整数。`);
    }
    parsed.id = rawPartner.id;
  }
  if (rawPartner.name !== undefined) {
    if (!isNonEmptyString(rawPartner.name)) {
      throw new Error(`${pathPrefix}.name 需要非空文本。`);
    }
    parsed.name = rawPartner.name.trim();
  }
  return parsed;
}

export function parseBuildConfig(rawBuild, appKey) {
  const pathPrefix = `apps.${appKey}.build`;
  if (!isMap(rawBuild)) {
    throw new Error(`${pathPrefix} 必须是对象。`);
  }
  const allowedBuildKeys = new Set([
    'vdf',
    'contentRoot',
    'buildOutput',
    'desc',
    'account',
    'branch',
    'exclusions',
    'depots',
  ]);
  assertAllowedKeys(rawBuild, allowedBuildKeys, pathPrefix);

  const parsed = {};
  for (const field of ['vdf', 'contentRoot', 'buildOutput', 'desc', 'account']) {
    if (rawBuild[field] !== undefined) {
      if (!isNonEmptyString(rawBuild[field])) {
        throw new Error(`${pathPrefix}.${field} 需要非空文本。`);
      }
      parsed[field] = rawBuild[field];
    }
  }
  if (rawBuild.branch !== undefined) {
    if (!isNonEmptyString(rawBuild.branch) || /\s/.test(rawBuild.branch)) {
      throw new Error(`${pathPrefix}.branch 必须是非空且不含空白字符的分支名。`);
    }
    if (rawBuild.branch.trim().toLowerCase() === 'default') {
      throw new Error(`安全拦截：${pathPrefix}.branch 禁止设为 default。`);
    }
    parsed.branch = rawBuild.branch.trim();
  }
  if (rawBuild.exclusions !== undefined) {
    parsed.exclusions = parseStringArray(rawBuild.exclusions, `${pathPrefix}.exclusions`);
  }
  if (rawBuild.depots !== undefined) {
    if (!isMap(rawBuild.depots) || !Object.keys(rawBuild.depots).length) {
      throw new Error(`${pathPrefix}.depots 必须是非空对象。`);
    }
    parsed.depots = {};
    for (const [depotIdKey, rawDepot] of Object.entries(rawBuild.depots)) {
      parsed.depots[depotIdKey] = parseDepotConfig(depotIdKey, rawDepot, `${pathPrefix}.depots`);
    }
  }
  return parsed;
}

export function findConfig(project, explicit) {
  if (explicit !== undefined) {
    if (!explicit.trim()) throw new Error('--config 需要配置文件路径。');
    const file = resolve(project, explicit);
    if (!existsSync(file) || !statSync(file).isFile()) throw new Error('配置文件不存在 ' + file + '。');
    return file;
  }
  const candidates = [
    'steamworks.json',
    '.agents/steamworks.json',
    '.codex/steamworks.json',
    '.claude/steamworks.json',
  ].filter((path) => {
    const full = join(project, path);
    return existsSync(full) && statSync(full).isFile();
  });
  if (candidates.length > 1) {
    throw new Error('发现多份项目配置，请用 --config 指定其中一份：' + candidates.join('、'));
  }
  return candidates.length ? join(project, candidates[0]) : null;
}

export function parseProject(configFile) {
  const config = JSON.parse(readFileSync(configFile, 'utf8').replace(/^\uFEFF/, ''));
  if (!isMap(config) || !isMap(config.apps) || !Object.keys(config.apps).length) {
    throw new Error('steamworks.json 必须有非空的 apps 对象。');
  }
  if (config.$schema !== undefined && (typeof config.$schema !== 'string' || !config.$schema.trim())) {
    throw new Error('$schema 需要非空文本。');
  }
  const projectPartner = config.partner !== undefined ? parsePartnerConfig(config.partner, 'partner') : undefined;
  const seen = new Set();
  const apps = new Map();
  for (const [key, app] of Object.entries(config.apps)) {
    if (!/^[\p{L}\p{N}_-]+$/u.test(key) || /^\d+$/.test(key) || !isMap(app) || !isAppId(app.appid)) {
      throw new Error('apps.' + key + ' 需要非数字别名和有效的整数 appid。');
    }
    assertNoSensitiveKeys(app, `apps.${key}`);
    if (seen.has(app.appid)) throw new Error('App ID ' + app.appid + ' 在项目中重复。');
    seen.add(app.appid);
    for (const field of ['label', 'parent']) {
      if (app[field] !== undefined && (typeof app[field] !== 'string' || !app[field].trim())) {
        throw new Error('apps.' + key + '.' + field + ' 需要非空文本。');
      }
    }
    const entry = { key, appid: app.appid, label: app.label, parent: app.parent, configured: true };
    if (app.partner !== undefined) {
      entry.partner = parsePartnerConfig(app.partner, `apps.${key}.partner`);
    }
    if (app.build !== undefined) {
      entry.build = parseBuildConfig(app.build, key);
    }
    apps.set(key, entry);
  }
  for (const app of apps.values()) {
    if (app.parent && (!apps.has(app.parent) || app.parent === app.key)) {
      throw new Error('apps.' + app.key + '.parent 需要项目中另一个 App 的别名。');
    }
  }
  for (const app of apps.values()) {
    const trail = new Set([app.key]);
    let cursor = app.parent;
    while (cursor) {
      if (trail.has(cursor)) {
        throw new Error('apps.' + app.key + '.parent 存在循环引用。');
      }
      trail.add(cursor);
      cursor = apps.get(cursor)?.parent;
    }
  }
  if (config.contentDir !== undefined && (typeof config.contentDir !== 'string' || !config.contentDir.trim())) {
    throw new Error('contentDir 需要非空的资料目录路径。');
  }
  return { apps, contentDir: config.contentDir, partner: projectPartner };
}

export function selectApp(apps, token) {
  if (!token.trim()) throw new Error('--app 不能为空。');
  if (apps.has(token)) return apps.get(token);
  if (!/^[1-9]\d*$/.test(token) || !isAppId(Number(token))) throw new Error('找不到 App 别名或有效 ID ' + token + '。');
  const appid = Number(token);
  return [...apps.values()].find((app) => app.appid === appid) ?? { appid, configured: false };
}

export function resolveApps({ project: rawProject, config: rawConfig, apps: appTokens } = {}) {
  if (!isNonEmptyString(rawProject)) throw new Error(usage);
  const project = resolve(rawProject);
  if (!existsSync(project) || !statSync(project).isDirectory()) throw new Error('项目根目录不存在 ' + project + '。');
  const configFile = findConfig(project, rawConfig);
  if (!configFile && !appTokens?.length) throw new Error('项目没有 Steamworks 配置。请用 --app 指定数字 App ID。');
  const { apps, contentDir, partner: projectPartner } = configFile ? parseProject(configFile) : { apps: new Map() };
  const content = contentDir === undefined ? undefined : resolve(project, contentDir);
  const selected = appTokens?.length ? appTokens.map((value) => selectApp(apps, value)) : [...apps.values()];
  const unique = [...new Map(selected.map((app) => [app.appid, app])).values()];
  const targets = unique.map((app) => {
    const mergedPartner = (app.configured && (projectPartner || app.partner))
      ? { ...(projectPartner ?? {}), ...(app.partner ?? {}) }
      : undefined;
    const base = mergedPartner ? { ...app, partner: mergedPartner } : app;
    if (!(content && app.configured)) {
      return base;
    }
    return {
      ...base,
      storeDir: join(content, 'apps', app.key, 'store'),
      assetsDir: join(content, 'apps', app.key, 'assets'),
      buildDir: join(content, 'apps', app.key, 'build'),
    };
  });
  const result = {
    project,
    config: configFile,
    mode: appTokens?.length ? 'selection' : 'inventory',
    contentDir: content,
    rulesFile: content === undefined ? undefined : join(content, 'STEAM_RULES.md'),
    targets,
  };
  if (projectPartner) {
    result.partner = projectPartner;
  }
  return result;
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
    const { values } = parseArgs({ options: {
      project: { type: 'string' },
      config: { type: 'string' },
      app: { type: 'string', multiple: true },
      help: { type: 'boolean' },
    } });
    if (values.help) {
      console.log(usage);
    } else {
      console.log(JSON.stringify(resolveApps({
        project: values.project,
        config: values.config,
        apps: values.app,
      }), null, 2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isAppId = (value) => Number.isInteger(value) && value > 0 && value <= 0xffffffff;
const usage = '用法：node resolve-apps.mjs --project <项目根目录> [--config <配置文件>] [--app <别名或 App ID>]…';

function findConfig(project, explicit) {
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

function parseProject(configFile) {
  const config = JSON.parse(readFileSync(configFile, 'utf8').replace(/^\uFEFF/, ''));
  if (!isMap(config) || !isMap(config.apps) || !Object.keys(config.apps).length) {
    throw new Error('steamworks.json 必须有非空的 apps 对象。');
  }
  if (config.$schema !== undefined && (typeof config.$schema !== 'string' || !config.$schema.trim())) {
    throw new Error('$schema 需要非空文本。');
  }
  const seen = new Set();
  const apps = new Map();
  for (const [key, app] of Object.entries(config.apps)) {
    if (!/^[\p{L}\p{N}_-]+$/u.test(key) || /^\d+$/.test(key) || !isMap(app) || !isAppId(app.appid)) {
      throw new Error('apps.' + key + ' 需要非数字别名和有效的整数 appid。');
    }
    if (seen.has(app.appid)) throw new Error('App ID ' + app.appid + ' 在项目中重复。');
    seen.add(app.appid);
    for (const field of ['label', 'parent']) {
      if (app[field] !== undefined && (typeof app[field] !== 'string' || !app[field].trim())) {
        throw new Error('apps.' + key + '.' + field + ' 需要非空文本。');
      }
    }
    apps.set(key, { key, appid: app.appid, label: app.label, parent: app.parent, configured: true });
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
  return { apps, contentDir: config.contentDir };
}

function selectApp(apps, token) {
  if (!token.trim()) throw new Error('--app 不能为空。');
  if (apps.has(token)) return apps.get(token);
  if (!/^[1-9]\d*$/.test(token) || !isAppId(Number(token))) throw new Error('找不到 App 别名或有效 ID ' + token + '。');
  const appid = Number(token);
  return [...apps.values()].find((app) => app.appid === appid) ?? { appid, configured: false };
}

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
    if (!values.project?.trim()) throw new Error(usage);
    const project = resolve(values.project);
    if (!existsSync(project) || !statSync(project).isDirectory()) throw new Error('项目根目录不存在 ' + project + '。');
    const configFile = findConfig(project, values.config);
    if (!configFile && !values.app?.length) throw new Error('项目没有 Steamworks 配置。请用 --app 指定数字 App ID。');
    const { apps, contentDir } = configFile ? parseProject(configFile) : { apps: new Map() };
    const content = contentDir === undefined ? undefined : resolve(project, contentDir);
    const selected = values.app?.length ? values.app.map((value) => selectApp(apps, value)) : [...apps.values()];
    const unique = [...new Map(selected.map((app) => [app.appid, app])).values()];
    const targets = unique.map((app) => content && app.configured ? {
      ...app,
      storeDir: join(content, 'apps', app.key, 'store'),
      assetsDir: join(content, 'apps', app.key, 'assets'),
    } : app);
    console.log(JSON.stringify({
      project,
      config: configFile,
      mode: values.app?.length ? 'selection' : 'inventory',
      contentDir: content,
      rulesFile: content === undefined ? undefined : join(content, 'STEAM_RULES.md'),
      targets,
    }, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

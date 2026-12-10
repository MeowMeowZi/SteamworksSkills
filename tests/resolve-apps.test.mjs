import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const scriptPath = join(rootDir, 'shared', 'scripts', 'resolve-apps.mjs');

function runResolver(args) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8',
    cwd: rootDir,
  });
}

function withTempProject(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'steamworks-resolve-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeJson(filePath, data, { bom = false } = {}) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  const text = JSON.stringify(data, null, 2) + '\n';
  writeFileSync(filePath, (bom ? '\uFEFF' : '') + text, 'utf8');
}

test('输出 --help 用法说明且退出码为 0', () => {
  const res = runResolver(['--help']);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /用法：node resolve-apps\.mjs/);
});

test('支持发现四种标准路径配置与 inventory 模式', () => {
  const candidates = [
    'steamworks.json',
    '.agents/steamworks.json',
    '.codex/steamworks.json',
    '.claude/steamworks.json',
  ];
  for (const relPath of candidates) {
    withTempProject((project) => {
      const configPath = join(project, relPath);
      writeJson(configPath, {
        $schema: '../schemas/steamworks.schema.json',
        apps: {
          game: { appid: 1234560, label: '正式版' },
          demo: { appid: 1234570, label: '试玩版', parent: 'game' },
        },
        contentDir: 'Steamworks',
      });

      const res = runResolver(['--project', project]);
      assert.equal(res.status, 0, res.stderr);
      const output = JSON.parse(res.stdout);
      assert.equal(output.project, resolve(project));
      assert.equal(output.config, configPath);
      assert.equal(output.mode, 'inventory');
      assert.equal(output.contentDir, resolve(project, 'Steamworks'));
      assert.equal(output.rulesFile, join(resolve(project, 'Steamworks'), 'STEAM_RULES.md'));
      assert.equal(output.targets.length, 2);
      assert.equal(output.targets[0].storeDir, join(resolve(project, 'Steamworks'), 'apps', 'game', 'store'));
      assert.equal(output.targets[1].assetsDir, join(resolve(project, 'Steamworks'), 'apps', 'demo', 'assets'));
    });
  }
});

test('selection 模式支持去重、数字 App ID 与未配置目标', () => {
  withTempProject((project) => {
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: { appid: 1234560, label: '正式版' },
      },
    });

    const res = runResolver([
      '--project', project,
      '--app', 'game',
      '--app', '1234560',
      '--app', '999999',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const output = JSON.parse(res.stdout);
    assert.equal(output.mode, 'selection');
    assert.equal(output.contentDir, undefined);
    assert.equal(output.rulesFile, undefined);
    assert.equal(output.targets.length, 2);
    assert.deepEqual(output.targets[0], {
      key: 'game',
      appid: 1234560,
      label: '正式版',
      configured: true,
    });
    assert.deepEqual(output.targets[1], {
      appid: 999999,
      configured: false,
    });
  });
});

test('支持无配置时直接传入数字 App ID', () => {
  withTempProject((project) => {
    const res = runResolver(['--project', project, '--app', '480']);
    assert.equal(res.status, 0, res.stderr);
    const output = JSON.parse(res.stdout);
    assert.equal(output.config, null);
    assert.equal(output.mode, 'selection');
    assert.deepEqual(output.targets, [{ appid: 480, configured: false }]);
  });
});

test('支持 UTF-8 BOM 与 Unicode 中文别名', () => {
  withTempProject((project) => {
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        '正式版_本体': { appid: 2233440 },
      },
    }, { bom: true });

    const res = runResolver(['--project', project, '--app', '正式版_本体']);
    assert.equal(res.status, 0, res.stderr);
    const output = JSON.parse(res.stdout);
    assert.equal(output.targets[0].key, '正式版_本体');
    assert.equal(output.targets[0].appid, 2233440);
  });
});

test('多份配置同时存在时报错并可通过 --config 显式指定', () => {
  withTempProject((project) => {
    writeJson(join(project, 'steamworks.json'), {
      apps: { game: { appid: 1000 } },
    });
    writeJson(join(project, '.agents/steamworks.json'), {
      apps: { demo: { appid: 2000 } },
    });

    const conflict = runResolver(['--project', project]);
    assert.equal(conflict.status, 1);
    assert.match(conflict.stderr, /发现多份项目配置/);

    const explicit = runResolver([
      '--project', project,
      '--config', '.agents/steamworks.json',
    ]);
    assert.equal(explicit.status, 0, explicit.stderr);
    const output = JSON.parse(explicit.stdout);
    assert.equal(output.targets[0].key, 'demo');
  });
});

test('同名目录 steamworks.json 不会被误判为配置文件', () => {
  withTempProject((project) => {
    mkdirSync(join(project, 'steamworks.json'));
    const noFile = runResolver(['--project', project]);
    assert.equal(noFile.status, 1);
    assert.match(noFile.stderr, /项目没有 Steamworks 配置/);

    writeJson(join(project, '.agents/steamworks.json'), {
      apps: { game: { appid: 3000 } },
    });
    const ok = runResolver(['--project', project]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).targets[0].appid, 3000);
  });
});

test('拒绝纯数字别名、重复 appid 与无效配置路径', () => {
  withTempProject((project) => {
    writeJson(join(project, 'steamworks.json'), {
      apps: { '12345': { appid: 1000 } },
    });
    const numAlias = runResolver(['--project', project]);
    assert.equal(numAlias.status, 1);
    assert.match(numAlias.stderr, /非数字别名/);

    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: { appid: 1000 },
        demo: { appid: 1000 },
      },
    });
    const dupId = runResolver(['--project', project]);
    assert.equal(dupId.status, 1);
    assert.match(dupId.stderr, /在项目中重复/);

    const missingCfg = runResolver(['--project', project, '--config', 'missing.json']);
    assert.equal(missingCfg.status, 1);
    assert.match(missingCfg.stderr, /配置文件不存在/);
  });
});

test('拦截 parent 不存在、自引用、双节点与三节点循环引用', () => {
  withTempProject((project) => {
    writeJson(join(project, 'steamworks.json'), {
      apps: { demo: { appid: 1001, parent: 'missing' } },
    });
    assert.equal(runResolver(['--project', project]).status, 1);

    writeJson(join(project, 'steamworks.json'), {
      apps: { demo: { appid: 1001, parent: 'demo' } },
    });
    assert.equal(runResolver(['--project', project]).status, 1);

    writeJson(join(project, 'steamworks.json'), {
      apps: {
        a: { appid: 1001, parent: 'b' },
        b: { appid: 1002, parent: 'a' },
      },
    });
    const cycle2 = runResolver(['--project', project]);
    assert.equal(cycle2.status, 1);
    assert.match(cycle2.stderr, /存在循环引用/);

    writeJson(join(project, 'steamworks.json'), {
      apps: {
        a: { appid: 1001, parent: 'b' },
        b: { appid: 1002, parent: 'c' },
        c: { appid: 1003, parent: 'a' },
      },
    });
    const cycle3 = runResolver(['--project', project]);
    assert.equal(cycle3.status, 1);
    assert.match(cycle3.stderr, /存在循环引用/);
  });
});

test('拒绝空白 --app、无效 App ID 与不存在的 --project', () => {
  withTempProject((project) => {
    for (const badApp of ['', '   ', '0', '-5', '4294967296', 'not-found']) {
      const res = runResolver(['--project', project, '--app', badApp]);
      assert.equal(res.status, 1, `expected failure for --app=${JSON.stringify(badApp)}`);
    }
  });

  const missingProject = runResolver(['--project', join(tmpdir(), 'nonexistent-steamworks-project-xyz')]);
  assert.equal(missingProject.status, 1);
  assert.match(missingProject.stderr, /项目根目录不存在/);
});

test('支持解析带 build 配置的 App 与 buildDir 输出', () => {
  withTempProject((project) => {
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: {
          appid: 1234560,
          label: '正式版',
          build: {
            contentRoot: 'Builds/Steam',
            buildOutput: 'Builds/Output',
            branch: 'staging',
            account: 'studio_bot',
            exclusions: ['*.pdb', '*.ilk'],
            depots: {
              1234561: {
                label: 'Windows',
                fileMappings: [
                  { localPath: 'Win64/*', depotPath: '.', recursive: true },
                ],
                exclusions: ['*.log'],
              },
            },
          },
        },
        demo: {
          appid: 1234570,
          parent: 'game',
          build: {
            vdf: 'Steamworks/apps/demo/build/app_build_1234570.vdf',
          },
        },
      },
      contentDir: 'Steamworks',
    });

    const res = runResolver(['--project', project, '--app', 'game', '--app', 'demo']);
    assert.equal(res.status, 0, res.stderr);
    const output = JSON.parse(res.stdout);
    assert.equal(output.targets[0].buildDir, join(resolve(project, 'Steamworks'), 'apps', 'game', 'build'));
    assert.equal(output.targets[0].build.branch, 'staging');
    assert.equal(output.targets[0].build.depots['1234561'].fileMappings[0].localPath, 'Win64/*');
    assert.equal(output.targets[1].build.vdf, 'Steamworks/apps/demo/build/app_build_1234570.vdf');
  });
});

test('拦截 build 中非法 branch=default、敏感凭据字段、无效 Depot ID 与空排除项', () => {
  withTempProject((project) => {
    for (const branch of ['default', 'Default', 'DEFAULT']) {
      writeJson(join(project, 'steamworks.json'), {
        apps: {
          game: { appid: 1000, build: { branch } },
        },
      });
      const res = runResolver(['--project', project]);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /禁止设为 default/);
    }

    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: { appid: 1000, build: { password: 'leak' } },
      },
    });
    const secretRes = runResolver(['--project', project]);
    assert.equal(secretRes.status, 1);
    assert.match(secretRes.stderr, /安全拦截/);

    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: { appid: 1000, build: { depots: { abc: {} } } },
      },
    });
    const depotRes = runResolver(['--project', project]);
    assert.equal(depotRes.status, 1);
    assert.match(depotRes.stderr, /Depot ID/);

    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: { appid: 1000, build: { exclusions: ['   '] } },
      },
    });
    const emptyExc = runResolver(['--project', project]);
    assert.equal(emptyExc.status, 1);
    assert.match(emptyExc.stderr, /需要非空文本/);
  });
});

test('支持顶层与 App 级 partner 解析、合并覆盖，并拦截非法 partner 字段', () => {
  withTempProject((project) => {
    writeJson(join(project, 'steamworks.json'), {
      partner: { id: 391403, name: '  Chengdu Yuchu TechnologyCo., Ltd.  ' },
      apps: {
        game: { appid: 5596340, label: '正式版' },
        demo: {
          appid: 5601150,
          label: '试玩版',
          parent: 'game',
          partner: { id: 999001, name: 'Demo Sub Partner' },
        },
      },
    });

    const res = runResolver(['--project', project, '--app', 'game', '--app', 'demo']);
    assert.equal(res.status, 0, res.stderr);
    const output = JSON.parse(res.stdout);
    assert.deepEqual(output.partner, { id: 391403, name: 'Chengdu Yuchu TechnologyCo., Ltd.' });
    assert.deepEqual(output.targets[0].partner, { id: 391403, name: 'Chengdu Yuchu TechnologyCo., Ltd.' });
    assert.deepEqual(output.targets[1].partner, { id: 999001, name: 'Demo Sub Partner' });

    // 空 partner、非法 id、敏感键与未知键均被拦截
    for (const badPartner of [
      {},
      { id: 0 },
      { name: '   ' },
      { id: 123, token: 'leak' },
      { id: 123, extra: 'unknown' },
    ]) {
      writeJson(join(project, 'steamworks.json'), {
        partner: badPartner,
        apps: { game: { appid: 1000 } },
      });
      const badRes = runResolver(['--project', project]);
      assert.equal(badRes.status, 1, `expected failure for partner=${JSON.stringify(badPartner)}`);
    }
  });
});

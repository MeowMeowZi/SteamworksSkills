import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadLocalConfig,
  locateSteamCmd,
  parseCliArgs,
  parseSteamCmdOutput,
  resolveTimeoutSeconds,
  runSteamPipe,
} from '../shared/scripts/steampipe-build.mjs';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const scriptPath = join(rootDir, 'shared', 'scripts', 'steampipe-build.mjs');

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8',
    cwd: rootDir,
    env: { ...process.env, ...env },
  });
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'steampipe-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFile(filePath, content) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function writeJson(filePath, data) {
  writeFile(filePath, JSON.stringify(data, null, 2) + '\n');
}

test('CLI --help 输出用法且退出码为 0', () => {
  const res = runCli(['--help']);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /用法：node steampipe-build\.mjs/);
  assert.match(res.stdout, /doctor/);
  assert.match(res.stdout, /preview/);
  assert.match(res.stdout, /upload/);
});

test('steamcmd 五级定位优先级及跨平台 SDK 目录树识别', () => {
  withTempDir((dir) => {
    const cliExe = join(dir, 'cli', 'steamcmd.exe');
    const envExe = join(dir, 'env', 'steamcmd.exe');
    const sdkRootWin = join(dir, 'sdk_win');
    const sdkWinExe = join(sdkRootWin, 'sdk', 'tools', 'ContentBuilder', 'builder', 'steamcmd.exe');
    const sdkRootLinuxArm = join(dir, 'sdk_arm');
    const sdkLinuxArmSh = join(sdkRootLinuxArm, 'sdk', 'tools', 'ContentBuilder', 'builder_linuxarm64', 'steamcmd.sh');
    const sdkRootMac = join(dir, 'sdk_mac');
    const sdkMacSh = join(sdkRootMac, 'sdk', 'tools', 'ContentBuilder', 'builder_osx', 'steamcmd.sh');
    const pathDir = join(dir, 'path_bin');
    const pathExe = join(pathDir, 'steamcmd.exe');

    for (const f of [cliExe, envExe, sdkWinExe, sdkLinuxArmSh, sdkMacSh, pathExe]) {
      writeFile(f, 'stub');
    }

    // 1. CLI 优先级最高
    const hitCli = locateSteamCmd({
      cliSteamcmd: cliExe,
      env: { STEAMCMD_PATH: envExe, PATH: pathDir },
      localConfig: { steamworksSdkDir: sdkRootWin },
      homeDir: join(dir, 'empty-home'),
      platform: 'win32',
    });
    assert.equal(hitCli.source, 'cli:--steamcmd');
    assert.equal(hitCli.path, cliExe);

    // 2. 环境变量高于 local.json 与 PATH
    const hitEnv = locateSteamCmd({
      env: { STEAMCMD_PATH: envExe, PATH: pathDir },
      localConfig: { steamworksSdkDir: sdkRootWin },
      homeDir: join(dir, 'empty-home'),
      platform: 'win32',
    });
    assert.equal(hitEnv.source, 'env:STEAMCMD_PATH');
    assert.equal(hitEnv.path, envExe);

    // 3. local.json 高于 PATH，且自动展开 SDK 目录树
    const hitLocal = locateSteamCmd({
      env: { PATH: pathDir },
      localConfig: { steamworksSdkDir: sdkRootWin },
      homeDir: join(dir, 'empty-home'),
      platform: 'win32',
    });
    assert.equal(hitLocal.source, 'local.json:steamworksSdkDir');
    assert.equal(hitLocal.path, sdkWinExe);

    // 4. Linux ARM64 与 macOS SDK 目录识别
    const hitArm = locateSteamCmd({
      cliSteamcmd: sdkRootLinuxArm,
      platform: 'linux',
      arch: 'arm64',
      homeDir: join(dir, 'empty-home'),
    });
    assert.equal(hitArm.path, sdkLinuxArmSh);

    const hitMac = locateSteamCmd({
      cliSteamcmd: sdkRootMac,
      platform: 'darwin',
      arch: 'arm64',
      homeDir: join(dir, 'empty-home'),
    });
    assert.equal(hitMac.path, sdkMacSh);

    // 5. PATH 兜底
    const hitPath = locateSteamCmd({
      env: { PATH: pathDir },
      localConfig: {},
      homeDir: join(dir, 'empty-home'),
      platform: 'win32',
    });
    assert.equal(hitPath.source, 'env:PATH');
    assert.equal(hitPath.path, pathExe);
  });
});

test('local.json 拦截密码或未知敏感字段', () => {
  withTempDir((dir) => {
    const localFile = join(dir, 'local.json');
    writeJson(localFile, { steamcmdPath: 'C:\\steamcmd.exe', password: 'secret' });
    assert.throws(
      () => loadLocalConfig({ env: { STEAMWORKS_LOCAL_CONFIG: localFile } }),
      /安全拦截/
    );
  });
});

test('doctor 在缺失 steamcmd 时返回缺失引导，环境完整时返回 ready=true', () => {
  withTempDir((dir) => {
    const project = join(dir, 'game_proj');
    const contentDir = join(project, 'Builds', 'Steam');
    writeFile(join(contentDir, 'Win64', 'game.exe'), 'bin');
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: {
          appid: 480,
          build: {
            contentRoot: 'Builds/Steam',
            account: 'build_bot',
            depots: { 481: { localPath: 'Win64/*', depotPath: '.' } },
          },
        },
      },
    });

    const missingCfg = join(dir, 'no_local.json');
    const notReady = runCli([
      'doctor',
      '--project', project,
      '--app', 'game',
      '--json',
    ], {
      STEAMWORKS_LOCAL_CONFIG: missingCfg,
      STEAMCMD_PATH: '',
      STEAMWORKS_SDK_DIR: '',
      PATH: '',
    });
    // 如果测试机器恰好有 C:\steamcmd\steamcmd.exe，用 unit 调用隔离 homeDir/platform 保证确定性
    assert.equal(notReady.status, 0);

    const isolatedDoctor = runSteamPipe({
      command: 'doctor',
      project,
      app: 'game',
      env: { STEAMWORKS_LOCAL_CONFIG: missingCfg, PATH: '' },
      homeDir: join(dir, 'empty_home'),
      platform: 'linux',
      arch: 'x64',
    });
    assert.equal(isolatedDoctor.ready, false);
    assert.equal(isolatedDoctor.steamcmd.found, false);
    assert.match(isolatedDoctor.guidance, /请勿将 Valve SDK 二进制提交到项目 Git/);

    const fakeSdk = join(dir, 'sdk');
    const fakeSteamCmd = join(fakeSdk, 'sdk', 'tools', 'ContentBuilder', 'builder_linux', 'steamcmd.sh');
    writeFile(fakeSteamCmd, '#!/bin/sh\n');
    const readyDoctor = runSteamPipe({
      command: 'doctor',
      project,
      app: 'game',
      steamcmd: fakeSdk,
      env: { STEAMWORKS_LOCAL_CONFIG: missingCfg },
      homeDir: join(dir, 'empty_home'),
      platform: 'linux',
      arch: 'x64',
    });
    assert.equal(readyDoctor.ready, true);
    assert.equal(readyDoctor.steamcmd.path, fakeSteamCmd);
    assert.equal(readyDoctor.apps[0].buildMode, 'generated');
  });
});

test('preview --no-exec 自动生成模式生成规范绝对路径 VDF 且强制 Preview=1 无 SetLive', () => {
  withTempDir((dir) => {
    const project = join(dir, 'proj');
    writeFile(join(project, 'Builds', 'Steam', 'Win64', 'Game.exe'), 'exe');
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: {
          appid: 1234560,
          build: {
            contentRoot: 'Builds/Steam',
            buildOutput: 'Steamworks/apps/game/build/output',
            branch: 'staging',
            exclusions: ['*.pdb'],
            depots: {
              1234561: {
                localPath: 'Win64/*',
                depotPath: '.',
                recursive: true,
                exclusions: ['*.log'],
              },
            },
          },
        },
      },
    });

    const result = runSteamPipe({
      command: 'preview',
      project,
      app: 'game',
      desc: 'v0.1.0 preview test',
      noExec: true,
      env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
    });

    assert.equal(result.executed, false);
    assert.equal(result.mode, 'generated');
    const appVdf = readFileSync(result.appBuildVdf, 'utf8');
    const depotVdf = readFileSync(result.depotVdfs[0], 'utf8');

    assert.match(appVdf, /"AppID" "1234560"/);
    assert.match(appVdf, /"Preview" "1"/);
    assert.doesNotMatch(appVdf, /"SetLive"/i);
    assert.ok(appVdf.includes(resolve(project, 'Builds', 'Steam')));
    assert.ok(appVdf.includes(result.depotVdfs[0]));
    assert.match(depotVdf, /"DepotID" "1234561"/);
    assert.match(depotVdf, /"FileExclusion" "\*\.pdb"/);
    assert.match(depotVdf, /"FileExclusion" "\*\.log"/);
  });
});

test('preview --no-exec 手写 VDF 模式派生安全副本（强制 Preview=1、剥离 SetLive、路径绝对化）且不改原文件', () => {
  withTempDir((dir) => {
    const project = join(dir, 'proj_custom');
    const buildDir = join(project, 'Steamworks', 'apps', 'game', 'build');
    const rawAppVdf = join(buildDir, 'app_build_1234560.vdf');
    const rawDepotVdf = join(buildDir, 'depot_build_1234561.vdf');
    const originalContent = `"AppBuild"
{
\t"AppID" "1234560"
\t"Desc" "manual build"
\t"Preview" "0"
\t"SetLive" "beta"
\t"ContentRoot" "../../../Builds"
\t"BuildOutput" "./output"
\t"Depots"
\t{
\t\t"1234561" "depot_build_1234561.vdf"
\t}
}
`;
    writeFile(rawAppVdf, originalContent);
    writeFile(rawDepotVdf, `"DepotBuild"\n{\n\t"DepotID" "1234561"\n\t"FileMapping"\n\t{\n\t\t"LocalPath" "*"\n\t\t"DepotPath" "."\n\t\t"Recursive" "1"\n\t}\n}\n`);
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: {
          appid: 1234560,
          build: { vdf: 'Steamworks/apps/game/build/app_build_1234560.vdf' },
        },
      },
    });

    const result = runSteamPipe({
      command: 'preview',
      project,
      app: 'game',
      noExec: true,
      env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
    });

    const previewVdf = readFileSync(result.appBuildVdf, 'utf8');
    assert.match(previewVdf, /"Preview" "1"/);
    assert.doesNotMatch(previewVdf, /"SetLive"/i);
    assert.ok(previewVdf.includes(resolve(buildDir, '../../../Builds')));
    assert.ok(previewVdf.includes(result.depotVdfs[0]));
    // 确认未改动原手写 VDF
    assert.equal(readFileSync(rawAppVdf, 'utf8'), originalContent);
  });
});

test('安全门禁：拒绝缺 --execute、--set-live default、--password 及未授权手写 VDF SetLive', () => {
  assert.throws(() => parseCliArgs(['upload', '--password', '123']), /禁止通过命令行参数/);
  assert.throws(() => parseCliArgs(['upload', '-p', '123']), /禁止通过命令行参数/);

  withTempDir((dir) => {
    const project = join(dir, 'proj_guard');
    const sdkDir = join(dir, 'sdk');
    const steamcmdExe = join(sdkDir, 'builder', 'steamcmd.exe');
    writeFile(steamcmdExe, 'exe');
    writeFile(join(project, 'Builds', 'game.exe'), 'bin');
    const customVdf = join(project, 'custom.vdf');
    writeFile(customVdf, `"AppBuild"\n{\n\t"AppID" "480"\n\t"SetLive" "beta"\n\t"Depots"\n\t{\n\t\t"481"\n\t\t{\n\t\t\t"FileMapping"\n\t\t\t{\n\t\t\t\t"LocalPath" "*"\n\t\t\t\t"DepotPath" "."\n\t\t\t}\n\t\t}\n\t}\n}\n`);
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: {
          appid: 480,
          build: { contentRoot: 'Builds', account: 'bot', depots: { 481: {} } },
        },
      },
    });

    // upload 缺少 --execute
    assert.throws(
      () => runSteamPipe({ command: 'upload', project, app: 'game', steamcmd: steamcmdExe }),
      /必须显式传入 --execute/
    );

    // --set-live default
    assert.throws(
      () => runSteamPipe({
        command: 'upload',
        project,
        app: 'game',
        execute: true,
        setLive: 'Default',
        steamcmd: steamcmdExe,
      }),
      /禁止设置为 default/
    );

    // 手写 VDF 含 SetLive "beta" 但未传 --allow-vdf-setlive
    assert.throws(
      () => runSteamPipe({
        command: 'upload',
        project,
        app: 'game',
        vdf: customVdf,
        execute: true,
        steamcmd: steamcmdExe,
        platform: 'win32',
        env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
      }),
      /--allow-vdf-setlive/
    );

    // 手写 VDF 含 SetLive "default" 时即使传 --allow-vdf-setlive 仍被拦截
    const defaultVdf = join(project, 'default_live.vdf');
    writeFile(defaultVdf, `"AppBuild"\n{\n\t"AppID" "480"\n\t"SetLive" "default"\n}\n`);
    assert.throws(
      () => runSteamPipe({
        command: 'upload',
        project,
        app: 'game',
        vdf: defaultVdf,
        execute: true,
        allowVdfSetLive: true,
        steamcmd: steamcmdExe,
        platform: 'win32',
        env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
      }),
      /禁止自动推送到玩家默认分支/
    );
  });
});

test('mock spawnFn 验证 upload 执行参数、BuildID 提取与 Steam Guard 错误识别', () => {
  withTempDir((dir) => {
    const project = join(dir, 'proj_exec');
    const steamcmdExe = join(dir, 'sdk', 'builder', 'steamcmd.exe');
    writeFile(steamcmdExe, 'exe');
    writeFile(join(project, 'Builds', 'app.exe'), 'bin');
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: {
          appid: 480,
          build: {
            contentRoot: 'Builds',
            account: 'ci_builder',
            depots: { 481: { localPath: '*', depotPath: '.' } },
          },
        },
      },
    });

    const calls = [];
    const okResult = runSteamPipe({
      command: 'upload',
      project,
      app: 'game',
      execute: true,
      setLive: 'staging',
      steamcmd: steamcmdExe,
      platform: 'win32',
      env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
      spawnFn: (cmd, args, opts) => {
        calls.push({ cmd, args, opts });
        return {
          status: 0,
          stdout: 'Building depot 481...\nBuildID 98765432\nSuccessfully finished app build for AppID 480.',
          stderr: '',
        };
      },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, steamcmdExe);
    assert.deepEqual(calls[0].args.slice(0, 3), ['+login', 'ci_builder', '+run_app_build']);
    assert.equal(calls[0].args[4], '+quit');
    assert.equal(calls[0].opts.shell, false);
    assert.equal(calls[0].opts.stdio[0], 'ignore');
    assert.equal(okResult.success, true);
    assert.equal(okResult.buildId, 98765432);
    assert.equal(okResult.setLive, 'staging');
    assert.match(readFileSync(okResult.appBuildVdf, 'utf8'), /"SetLive" "staging"/);

    // 验证 Steam Guard / 未登录缓存识别
    const authResult = runSteamPipe({
      command: 'preview',
      project,
      app: 'game',
      steamcmd: steamcmdExe,
      platform: 'win32',
      env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
      spawnFn: () => ({
        status: 5,
        stdout: 'Logging in user \'ci_builder\' to Steam Public...\nCached credentials not found.\nFAILED login with result code 5 (Invalid Password)',
        stderr: '',
      }),
    });
    assert.equal(authResult.success, false);
    assert.equal(authResult.authRequired, true);
    assert.match(authResult.loginCommand, /\+login ci_builder/);

    const parsedGuard = parseSteamCmdOutput('Two-factor code mismatch\nSteam Guard error');
    assert.equal(parsedGuard.authRequired, true);
    assert.equal(parsedGuard.success, false);
  });
});

test('--timeout 校验、默认超时传递与 ETIMEDOUT 降级 manualCommand 输出', () => {
  assert.equal(resolveTimeoutSeconds(undefined, 'preview'), 120);
  assert.equal(resolveTimeoutSeconds(undefined, 'upload'), 1800);
  assert.equal(resolveTimeoutSeconds('0', 'upload'), 0);
  assert.equal(resolveTimeoutSeconds(45, 'preview'), 45);
  assert.throws(() => resolveTimeoutSeconds(-1, 'preview'), /非负整数/);
  assert.throws(() => parseCliArgs(['preview', '--timeout=-1']), /非负整数/);
  assert.throws(() => parseCliArgs(['preview', '--timeout', 'abc']), /非负整数/);
  assert.throws(() => parseCliArgs(['preview', '--timeout', '1.5']), /非负整数/);

  withTempDir((dir) => {
    const project = join(dir, 'proj_timeout');
    const steamcmdExe = join(dir, 'sdk', 'builder', 'steamcmd.exe');
    writeFile(steamcmdExe, 'exe');
    writeFile(join(project, 'Builds', 'app.exe'), 'bin');
    writeJson(join(project, 'steamworks.json'), {
      apps: {
        game: {
          appid: 480,
          build: {
            contentRoot: 'Builds',
            account: 'ci_builder',
            depots: { 481: { localPath: '*', depotPath: '.' } },
          },
        },
      },
    });

    const recordedOpts = [];
    // 默认 preview=120s，且验证 ETIMEDOUT 时给出 manualCommand
    const timedOutPreview = runSteamPipe({
      command: 'preview',
      project,
      app: 'game',
      steamcmd: steamcmdExe,
      platform: 'win32',
      env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
      spawnFn: (_cmd, _args, opts) => {
        recordedOpts.push(opts);
        const err = new Error('ETIMEDOUT');
        err.code = 'ETIMEDOUT';
        return { status: null, error: err, stdout: 'Steam Console Client', stderr: '' };
      },
    });
    assert.equal(recordedOpts[0].timeout, 120000);
    assert.equal(timedOutPreview.timedOut, true);
    assert.equal(timedOutPreview.timeoutSec, 120);
    assert.equal(timedOutPreview.success, false);
    assert.match(timedOutPreview.manualCommand, /\+login ci_builder \+run_app_build/);

    // upload 默认 1800s，--timeout 0 不设 timeout
    runSteamPipe({
      command: 'upload',
      project,
      app: 'game',
      execute: true,
      steamcmd: steamcmdExe,
      platform: 'win32',
      env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
      spawnFn: (_cmd, _args, opts) => {
        recordedOpts.push(opts);
        return { status: 0, stdout: 'BuildID 111222', stderr: '' };
      },
    });
    assert.equal(recordedOpts[1].timeout, 1800000);

    runSteamPipe({
      command: 'upload',
      project,
      app: 'game',
      execute: true,
      timeout: '0',
      steamcmd: steamcmdExe,
      platform: 'win32',
      env: { STEAMWORKS_LOCAL_CONFIG: join(dir, 'none.json') },
      spawnFn: (_cmd, _args, opts) => {
        recordedOpts.push(opts);
        return { status: 0, stdout: 'BuildID 111223', stderr: '' };
      },
    });
    assert.equal(recordedOpts[2].timeout, undefined);
  });
});

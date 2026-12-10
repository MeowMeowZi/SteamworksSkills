---
name: steamworks
description: 为指定项目和 App 准备、核对或更新 Steamworks 商店草稿和应用设置，并支持通过 SteamPipe（steamcmd）执行游戏版本构建体检、Preview 预演与安全上传。
---

# Steamworks

用 `/steamworks <任务>` 指定 App 和操作范围。本地资料以项目的 `CLAUDE.md`、`AGENTS.md`、资料目录的 `STEAM_RULES.md`、现有文件和用户确认的构建为依据。

## 确定项目和 App

新配置放在项目根目录的 `steamworks.json`，已有的 `.agents/steamworks.json`、`.codex/steamworks.json` 或 `.claude/steamworks.json` 也可使用。配置记录 `apps`，每个别名对应已核实的 `appid`，可附 `label`、用于识别关联 App 的 `parent` 和机构 `partner`，并支持在顶层声明默认 `partner`（`{ "id": <PartnerID>, "name": "<机构名>" }`）用于多组织视图核对。`contentDir` 可选，相对路径从项目根目录解析。只在用户要求配置时创建或更新配置。

用随技能附带的解析器确认目标。可重复 `--app`，接受配置别名或数字 App ID。省略 `--app` 时只盘点配置。没有配置时仍可使用明确的数字 App ID。

```bash
node "${CLAUDE_SKILL_DIR}/scripts/resolve-apps.mjs" --project "${CLAUDE_PROJECT_DIR}" --app demo
```

存在多份配置时，确认本次所用文件，并传入明确的 `--config <path>`。例如，已选定根目录配置时执行以下命令。

```bash
node "${CLAUDE_SKILL_DIR}/scripts/resolve-apps.mjs" --project "${CLAUDE_PROJECT_DIR}" --config "${CLAUDE_PROJECT_DIR}/steamworks.json" --app game --app demo
```

需要本地资料时，读取 `contentDir` 下的 `STEAM_RULES.md`，以解析器输出的 `storeDir` 和 `assetsDir` 分别定位文案和素材。只有项目规则明确共用的本地资料才从关联 App 取用。

## 连接 Steamworks

使用已连接的 Claude in Chrome 浏览器。需要启用集成时，由用户用 `claude --chrome` 启动 Claude Code，或在会话中运行 `/chrome` 检查连接、选择浏览器或重连。由用户决定浏览器与站点权限。[Claude in Chrome 官方文档](https://code.claude.com/docs/en/chrome)

集成不可用时，可使用用户已配置且授权的浏览器工具。若没有可用的浏览器连接，按任务范围完成可用的本地准备，并说明哪些后台步骤待核对。登录、验证码或人机验证由用户在 Valve 官方页面完成，凭据留在浏览器会话中。

## 执行与验收

1. 核对任务只读取后台。写入任务按用户指定的 App、页面、字段、语言和资产保存草稿。送审、发布、构建上传、分支上线和删除各需对应的明确授权。
2. 按任务查阅[原生 Steamworks 操作参考](references/native-steamworks.md)。在 `partner.steamgames.com` 的目标页面核对 App ID、产品名称和机构，再使用页面控件。
3. 写入前读取当前值并列出实际差异。已一致的值直接记为已核对。补空白时保留并报告已有的不同值。保存前再次核对当前 App 和提交范围。
4. 保存后重新打开每个 App 的原编辑页，逐项核对实际值和目标值。保存超时或结果不明时先回读，再决定是否补交尚缺的项目。按实际证据分别记录草稿、发布状态和清单。任务或项目要求验收清单时，在保存前后核对对应 App 的必需项。

## 构建上传（SteamPipe）

涉及游戏版本上传、Depot 配置或 SteamPipe 构建时，先阅读 [SteamPipe 构建上传手册](references/steampipe-upload.md)，再使用 `${CLAUDE_SKILL_DIR}/scripts/steampipe-build.mjs`：

1. **只读体检**：运行 `doctor --project "${CLAUDE_PROJECT_DIR}"` 核对本机 `steamcmd` 定位（不入库 SDK 二进制）、账号名与构建目录。
2. **安全预演**：运行 `preview`（强制 `Preview "1"` 并剥离 `SetLive`，支持 `--no-exec` 仅审查 VDF）。未登录或需 Steam Guard 时由用户在本地终端交互登录，严禁传递或写入明文密码。
3. **确认后上传**：获得用户对 App ID、Depot、内容目录与目标测试分支的明确确认后，执行 `upload --execute`（严禁 `--set-live default`）。
4. **后台回读**：提取 `BuildID` 后前往 `partner.steamgames.com/apps/builds/<appid>` 与 `#BuildChecklist` 回读核对。

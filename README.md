# Steamworks Skills

在 Antigravity、Codex 和 Claude Code 中操作已登录的 Steamworks 官方后台，并支持通过本机 `steamcmd` 执行 SteamPipe 游戏版本构建体检、Preview 预演与安全上传。技能按游戏项目绑定 App ID（与可选 Depot/构建目录），支持商店文案和图片、本地化应用名称、支持语言、内容调查、清单核对以及 SteamPipe 构建交付。保存或上传后重新打开目标 App 逐项回读。

## 安装

项目级安装适合只在当前游戏项目使用。用户级安装适合同一系统账户下的多个项目。

### 让 AI 一键安装

选一条指令复制到 Antigravity、Codex 或 Claude Code 对话。安装到项目时，先打开游戏项目，或在指令中给出项目根目录。

**Antigravity · 项目级**

```text
请按 https://github.com/MeowMeowZi/SteamworksSkills 的 README，把 Antigravity 版 Steamworks Skill 安装（或更新）到当前项目，并验证安装。
```

**Antigravity · 用户级**

```text
请按 https://github.com/MeowMeowZi/SteamworksSkills 的 README，把 Antigravity 版 Steamworks Skill 安装（或更新）到当前系统用户目录，并验证安装。
```

**Codex · 项目级**

```text
请按 https://github.com/MeowMeowZi/SteamworksSkills 的 README，把 Codex 版 Steamworks Skill 安装到当前项目，并验证安装。
```

**Codex · 用户级**

```text
请按 https://github.com/MeowMeowZi/SteamworksSkills 的 README，把 Codex 版 Steamworks Skill 安装到当前系统用户目录，并验证安装。
```

**Claude Code · 项目级**

```text
请按 https://github.com/MeowMeowZi/SteamworksSkills 的 README，把 Claude Code 版 Steamworks Skill 安装到当前项目，并验证安装。
```

**Claude Code · 用户级**

```text
请按 https://github.com/MeowMeowZi/SteamworksSkills 的 README，把 Claude Code 版 Steamworks Skill 安装到当前系统用户目录，并验证安装。
```

### 安装步骤

| 客户端 | 仓库源目录 | 用户级目标 | 项目级目标（相对项目根目录） | 调用 |
| --- | --- | --- | --- | --- |
| Antigravity | [antigravity/steamworks](antigravity/steamworks) | `~/.gemini/config/skills/steamworks` | `.agents/skills/steamworks`（同项目共用 Codex 时可用 `.agent/skills/steamworks`） | 自动按需触发（或直呼 `steamworks` 技能） |
| Codex | [codex/steamworks](codex/steamworks) | `~/.agents/skills/steamworks` | `.agents/skills/steamworks` | `$steamworks` |
| Claude Code | [claude/steamworks](claude/steamworks) | `~/.claude/skills/steamworks` | `.claude/skills/steamworks` | `/steamworks` |

1. 根据用户选定的客户端和作用域选一组源目录与目标目录。项目级以用户指定的项目根目录为准，其次用当前会话打开的项目根目录。用户级的 `~` 指当前系统用户的主目录。客户端或范围不明确时，只确认缺少的选项。
2. 将仓库的 `main` 分支克隆到临时目录，或读取用户指定的本地副本。从表中选择对应的源目录。手动安装也使用同样的目录和步骤。
3. 更新已有安装时，沿用所选作用域内客户端已加载的目录。旧版 Codex 用户目录可能是 `~/.codex/skills/steamworks`。覆盖前将有改动的文件备份到技能搜索目录之外。复制完整的 `steamworks` 目录，使入口为 `<目标>/SKILL.md`。
4. 对照源目录核对安装文件，包括 `SKILL.md`、`references/native-steamworks.md`、`references/steampipe-upload.md`、`scripts/resolve-apps.mjs`、`scripts/steampipe-build.mjs`，以及 Antigravity 版的 `references/antigravity-browser.md` 或 Codex 版的 `agents/openai.yaml`。完成后报告客户端、安装范围、绝对路径和调用方式。安装操作仅涉及技能文件，App ID 与本机 Steamworks SDK 在下一节单独配置。

#### Antigravity 免复制跟踪更新（推荐用于本地维护）

如果你希望游戏项目自动同步本仓库的最新更新、省去每次覆盖复制，可在本地克隆本仓库后，在游戏项目的 `.agents/skills.json`（或全局 `~/.gemini/config/skills.json`）中直接声明引用 `antigravity` 目录：

```json
{
  "entries": [
    {
      "path": "/path/to/SteamworksSkills/antigravity"
    }
  ]
}
```

之后只要在 `SteamworksSkills` 仓库执行 `git pull`，游戏项目在下一次对话即自动使用最新版技能。

若两个作用域都有同名技能，报告两个路径：**Antigravity 为工作区项目级优先于用户级**，Claude Code 为用户级优先于项目级，Codex 可能同时列出两份。[Codex 同名技能规则](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills) · [Claude Code 同名技能规则](https://code.claude.com/docs/en/skills#resolve-skills-that-share-a-name)

若客户端未显示新技能，在 Antigravity 中开启新对话即可重新发现，在 Codex 中重启应用，在 Claude Code 中运行 `/reload-skills`。[Codex 技能目录](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills) · [Claude Code 技能目录](https://code.claude.com/docs/en/skills#choose-where-skills-load)

### 浏览器接入方式

- **Antigravity**：默认开箱即用内置 `browser` subagent，按 [antigravity-browser.md](antigravity/steamworks/references/antigravity-browser.md) 处理 Steam Guard 登录暂停/同会话恢复与 `browser_sandbox/uploads` 图片暂存上传；若已配置并启用 Chrome DevTools 等外部浏览器 MCP，也可按需切换使用。
- **Codex / Claude Code**：需连接已登录 Steamworks 的浏览器。登录及验证在 Valve 官方页面完成。Claude Code 可用 `claude --chrome` 连接 Claude in Chrome 扩展。[Claude Code 浏览器集成](https://code.claude.com/docs/en/chrome)

### SteamPipe 构建上传环境准备（不入库 SDK）

若需要使用游戏版本构建上传功能，本仓库**不打包** Valve SDK 二进制。请将已获取的 Steamworks SDK（如 `steamworks_sdk_165.zip`）解压到非 Git 目录（例如 `C:\Tools\steamworks_sdk`），并通过以下任一方式指定：

- 环境变量 `STEAMWORKS_SDK_DIR`（或 `STEAMCMD_PATH`）
- 本机配置 `~/.steamworks-skills/local.json`（仅记录 `steamworksSdkDir` / `steamcmdPath` 与可选的 `buildAccount`，**严禁写入密码**）
- 命令行参数 `--steamcmd <路径>`

详细参数、手写 VDF 兼容模式与 Steam Guard 本地交互登录说明见 [SteamPipe 构建上传手册](shared/references/steampipe-upload.md)。

## 绑定游戏项目

在游戏项目根目录创建 `steamworks.json`（或放在 `.agents/steamworks.json`），把示例数字换成实际 App ID（如需构建上传，可继续在对应 App 下添加可选 `build` 字段）。Antigravity、Codex 和 Claude Code 可以读同一份配置。仓库内提供了可直接复制的 [示例配置](examples/steamworks.json)、[JSON Schema](schemas/steamworks.schema.json) 与 [项目规则模板](examples/STEAM_RULES.md)。

```json
{
  "$schema": "./schemas/steamworks.schema.json",
  "partner": {
    "id": 123456,
    "name": "Example Studio Ltd."
  },
  "apps": {
    "game": {
      "appid": 1234560,
      "label": "正式版",
      "build": {
        "contentRoot": "Builds/Steam",
        "branch": "staging",
        "exclusions": ["*.pdb"],
        "depots": {
          "1234561": { "localPath": "Win64/*", "depotPath": "." }
        }
      }
    },
    "demo": { "appid": 1234570, "label": "试玩版", "parent": "game" }
  },
  "contentDir": "Steamworks"
}
```

`partner`（`id` / `name`）可选，用于在多组织 Steamworks 账号下核对机构视图（支持顶层默认与 App 级覆盖）。`contentDir` 可以省略。使用本地素材时，相对路径从游戏项目根目录计算。该目录下的 `STEAM_RULES.md` 用于记录项目规则，`apps/<别名>/store` 用于商店文案，`apps/<别名>/assets` 用于图片和视频，`apps/<别名>/build` 可放置手写 VDF 或构建输出（建议将 `output/` 加入 `.gitignore`；分块缓存建议保留以加速后续增量上传）。已有 `.agents/steamworks.json`、`.codex/steamworks.json` 或 `.claude/steamworks.json` 也可使用。项目中有多份配置时，指定本次使用的文件。

若项目每次构建输出到带哈希/时间戳的新目录，可在配置中省略 `contentRoot` 与 `account`，在执行 `preview` / `upload` 时通过 `--content-root` 显式传入并沿用各机 `~/.steamworks-skills/local.json`；`doctor` 与 `preview` 均支持对产物目录执行文件体积统计与未排除调试残留（`*.pdb`、`*_DoNotShip` 等）预检；配置中的 `build.branch` 仅在显式传 `--set-live` 或 `--use-configured-branch` 时生效。

仅核对或修改一个明确的 App ID 时，可直接在请求中给出数字。用于核对项目绑定的可选脚本需要 Node.js（>=18.3），并支持 `--config` 选择配置、重复使用 `--app` 选择 App。

## 示例

```text
请使用 steamworks 技能核对本项目 Demo 的构建清单，只读
$steamworks 核对本项目 Demo 的构建清单，只读
/steamworks 把本项目 Demo 的日语简介保存到商店草稿，保存后回读
请使用 steamworks 技能为本项目正式版执行 SteamPipe 构建体检和 Preview 预演
```

同步默认保存草稿；构建默认先体检与 `Preview "1"` 预演。发布、送审、删除、真实上传或上线构建需要对应的明确请求（且脚本严格拦截推送到 `default` 分支）。实际操作按 App、页面、字段、语言和素材/Depot 核对范围，并逐项确认保存或回读结果。

## 仓库维护与测试

App 解析器、SteamPipe 构建脚本与参考手册（[原生后台](shared/references/native-steamworks.md)、[SteamPipe 构建上传](shared/references/steampipe-upload.md)）统一在 [shared/](shared) 下维护，不直接手改各客户端下的同步副本。修改共享文件后，运行以下命令同步到三端并执行全量校验与测试（零外部依赖，仅需 Node.js）：

```bash
npm run sync   # 将 shared/ 同步到 antigravity/、claude/、codex/
npm run check  # 校验三端副本与 shared/ 零漂移
npm test       # 运行单元测试与仓库完整性测试
```

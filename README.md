# Steamworks Skills

在 Codex 和 Claude Code 中操作已登录的 Steamworks 官方后台。技能按游戏项目绑定 App ID，支持商店文案和图片、本地化应用名称、支持语言、内容调查和清单核对。保存后重新打开目标 App 逐项回读。

## 安装

项目级安装适合只在当前游戏项目使用。用户级安装适合同一系统账户下的多个项目。

### 让 AI 一键安装

选一条指令复制到 Codex 或 Claude Code 对话。安装到项目时，先打开游戏项目，或在指令中给出项目根目录。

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
| Codex | [codex/steamworks](codex/steamworks) | `~/.agents/skills/steamworks` | `.agents/skills/steamworks` | `$steamworks` |
| Claude Code | [claude/steamworks](claude/steamworks) | `~/.claude/skills/steamworks` | `.claude/skills/steamworks` | `/steamworks` |

1. 根据用户选定的客户端和作用域选一组源目录与目标目录。项目级以用户指定的项目根目录为准，其次用当前会话打开的项目根目录。用户级的 `~` 指当前系统用户的主目录。客户端或范围不明确时，只确认缺少的选项。
2. 将仓库的 `main` 分支克隆到临时目录，或读取用户指定的本地副本。从表中选择对应的源目录。手动安装也使用同样的目录和步骤。
3. 更新已有安装时，沿用所选作用域内客户端已加载的目录。旧版 Codex 用户目录可能是 `~/.codex/skills/steamworks`。覆盖前将有改动的文件备份到技能搜索目录之外。复制完整的 `steamworks` 目录，使入口为 `<目标>/SKILL.md`。
4. 对照源目录核对安装文件，包括 `SKILL.md`、`references/native-steamworks.md`、`scripts/resolve-apps.mjs`，以及 Codex 版的 `agents/openai.yaml`。完成后报告客户端、安装范围、绝对路径和调用指令。安装操作仅涉及技能文件，App ID 在下一节单独配置。

若两个作用域都有同名技能，报告两个路径。Codex 可能同时列出两份，Claude Code 优先加载用户级副本。[Codex 同名技能规则](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills) · [Claude Code 同名技能规则](https://code.claude.com/docs/en/skills#resolve-skills-that-share-a-name)

若客户端未显示新技能，在 Codex 中重启应用，在 Claude Code 中运行 `/reload-skills`。[Codex 技能目录](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills) · [Claude Code 技能目录](https://code.claude.com/docs/en/skills#choose-where-skills-load)

使用技能操作后台时，需连接已登录 Steamworks 的浏览器。登录及验证在 Valve 官方页面完成。Claude Code 可用 `claude --chrome` 连接 Claude in Chrome 扩展。[Claude Code 浏览器集成](https://code.claude.com/docs/en/chrome)

## 绑定游戏项目

在游戏项目根目录创建 `steamworks.json`，把示例数字换成实际 App ID。Codex 和 Claude Code 可以读同一份配置。

```json
{
  "apps": {
    "game": { "appid": 1234560, "label": "正式版" },
    "demo": { "appid": 1234570, "label": "试玩版", "parent": "game" }
  },
  "contentDir": "Steamworks"
}
```

`contentDir` 可以省略。使用本地素材时，相对路径从游戏项目根目录计算。该目录下的 `apps/<别名>/store` 用于商店文案，`apps/<别名>/assets` 用于图片和视频。已有 `.codex/steamworks.json` 或 `.claude/steamworks.json` 也可使用。项目中有多份配置时，指定本次使用的文件。

仅核对或修改一个明确的 App ID 时，可直接在请求中给出数字。用于核对项目绑定的可选脚本需要 Node.js，并支持 `--config` 选择配置、重复使用 `--app` 选择 App。

## 示例

```text
$steamworks 核对本项目 Demo 的构建清单，只读
/steamworks 把本项目 Demo 的日语简介保存到商店草稿，保存后回读
```

同步默认保存草稿。发布、送审、删除或上线构建需要对应的明确请求。实际操作按 App、页面、字段、语言和素材核对范围，并逐项确认保存结果。

两个安装目录中的 App 解析器和 [原生后台参考](codex/steamworks/references/native-steamworks.md) 用于同一工作流程。修改这些共享文件时，在两版中同步更新。

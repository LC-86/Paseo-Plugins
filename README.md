# Paseo Plugins

用于开发和维护个人 Paseo 插件的开源仓库。

## 输入框增强试用版

「Paseo Composer Trial」提供行内智能体配置、技能和图片引用。试用版使用独立应用标识、设备偏好和本机 daemon，数据位于 `~/Library/Application Support/Paseo Composer Trial/`。

### 构建和安装

在 macOS 上使用 Node.js 22 或更高版本。传入一个新的绝对路径，脚本会获取固定版本的 Paseo、应用改动并构建本机 `.app`。

```bash
./scripts/build-macos-trial.sh /absolute/path/to/new-trial-checkout
```

1. 打开脚本输出位置的 `Paseo Composer Trial.app`。首次启动时按提示完成或跳过设置。
2. 在试用版的「设置 → 插件 → 更多操作 → 从来源安装」中，粘贴应用包内 `Contents/Resources/composer-enhancement-plugin` 目录的绝对路径。
3. 切换到「已安装」，打开 **Composer Enhancement**，分别设置行内智能体引用、行内技能和行内图片。插件行上的开关控制整体启停。

从终端操作试用版时，请直接运行应用包内的 `Contents/Resources/bin/paseo`。它默认连接试用版自己的 daemon。

### 试用

运行源码 Web 回归或排查默认 3 GiB 下的 OOM，见 [Web 回归运行说明](docs/web-regression.md)。下面的 macOS 应用包验收独立执行。

- 用 `/` 或 `$` 选择当前 Agent 的技能。用 `@` 搜当前主机的智能体配置或工作区文件；两类候选分组显示。
- 仅明确选择的配置显示其名称、图标和颜色，可与技能、图片及普通文字混排。普通手输名称仍是普通文字。智能体引用只改善选择和显示，不是新的任务派发指令，也不限制主代理选择其他角色。
- 在草稿里的不同位置粘贴、选择或拖入图片。正文和上方缩略图都可以删除相应图片。
- 带着现有草稿分别切换三项增强，再停用插件，检查正文和待发送附件。关闭智能体增强后引用回到可读普通文字，仍可编辑、发送，不取消运行中的任务。

验收细节和反馈入口见 [规格 #1](https://github.com/LC-86/Paseo-Plugins/issues/1) 和 [Agent 配置引用规格 #9](https://github.com/LC-86/Paseo-Plugins/issues/9)。本轮实际结果与交付限制见 [#12 验证记录](docs/verification/issue-12.md)。

改动涉及输入框和已发送消息时，用同一条含多个智能体引用、技能、两张图片和中文标点的消息验收两个界面。脚本通过 `ai-test` 在隔离 macOS 环境运行，输出浅色、深色和窄窗口下输入框、发送后和刷新后的配对截图，并检查原生图片恢复。

```bash
node scripts/macos-evidence.mjs verify references "/path/to/Paseo Composer Trial.app"
```

大图关闭按钮单独用 `verify lightbox` 检查鼠标点击。常规的 `references` 场景用 Escape 关闭大图。`references` 场景最后还会新建一个工作区，确认第一条消息里的两张图片在发送后和刷新后都留在正文原位。

段落批注用 `verify passages` 检查：在流式回复的第二个列表项上引用、保存到草稿、发送，并核对 Agent 实际收到的文字。被测插件从本仓库源码安装，记录见 [#21 验证记录](docs/verification/issue-21.md)。

## 日常版

试用版验收通过后，用同一版本的源码构建日常版。

```bash
./scripts/build-macos.sh daily /absolute/path/to/new-daily-checkout
```

日常包沿用 Paseo 的应用标识、桌面数据目录和 daemon。它使用本地签名，客户端更新通过本仓库的构建流程安装。升级时，先更新 `scripts/prepare-host.sh` 中固定的上游版本和提交，构建并验收试用版，再构建日常包。

替换同版本的日常包前，可以在隔离 macOS 环境验证 daemon、工作区、已安装插件和未发送草稿能否保留。第二个包是当前正在使用的版本。

```bash
node scripts/macos-evidence.mjs verify replacement "/path/to/new/Paseo.app" "/path/to/current/Paseo.app"
```

构建脚本在 `.app` 同级输出 `.app.build.json`，记录本仓库提交、Paseo 上游提交、工作树状态和包指纹。验证命令先核对包指纹，再把实际测试归档的 SHA-256、运行编号和结果写入运行目录内的 `paseo-verification.json`。试用版与日常版的 `rendererSha256` 相同，表示这两个包的界面文件逐字节一致。

插件和构建脚本采用 [MIT 许可证](LICENSE)。Paseo 源码补丁沿用 [Paseo 许可证](LICENSE-PASEO)。

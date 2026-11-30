# Paseo Plugins

用于开发和维护个人 Paseo 插件的开源仓库。

## 输入框增强试用版

「Paseo Composer Trial」提供行内技能和图片引用。试用版使用独立应用标识、设备偏好和本机 daemon，数据位于 `~/Library/Application Support/Paseo Composer Trial/`。

### 构建和安装

在 macOS 上使用 Node.js 22 或更高版本。传入一个新的绝对路径，脚本会获取固定版本的 Paseo、应用改动并构建本机 `.app`。

```bash
./scripts/build-macos-trial.sh /absolute/path/to/new-trial-checkout
```

1. 打开脚本输出位置的 `Paseo Composer Trial.app`。首次启动时按提示完成或跳过设置。
2. 在试用版的「设置 → 插件 → 更多操作 → 从来源安装」中，粘贴应用包内 `Contents/Resources/composer-enhancement-plugin` 目录的绝对路径。
3. 切换到「已安装」，打开 **Composer Enhancement**，分别设置行内技能和行内图片。插件行上的开关控制整体启停。

从终端操作试用版时，请直接运行应用包内的 `Contents/Resources/bin/paseo`。它默认连接试用版自己的 daemon。

### 试用

- 用 `/` 或 `$` 选择当前 Agent 的技能。用 `@` 搜工作区文件。
- 在草稿里的不同位置粘贴、选择或拖入图片。正文和上方缩略图都可以删除相应图片。
- 带着现有草稿分别切换两项增强，再停用插件，检查正文和待发送附件。

验收细节和反馈入口见 [规格 #1](https://github.com/LC-86/Paseo-Plugins/issues/1)。

## 日常版

试用版验收通过后，用同一版本的源码构建日常版。

```bash
./scripts/build-macos.sh daily /absolute/path/to/new-daily-checkout
```

日常包沿用 Paseo 的应用标识、桌面数据目录和 daemon。它使用本地签名，客户端更新通过本仓库的构建流程安装。升级时，先更新 `scripts/prepare-host.sh` 中固定的上游版本和提交，构建并验收试用版，再构建日常包。

替换同版本的日常包前，可在 macOS 隔离环境运行 `scripts/smoke-macos-daily.mjs`。它用原版和日常包验证同一 daemon、工作区、已安装插件和未发送草稿能否跨替换保留。

插件和构建脚本采用 [MIT 许可证](LICENSE)。Paseo 源码补丁沿用 [Paseo 许可证](LICENSE-PASEO)。

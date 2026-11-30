# Paseo Plugins

用于开发和维护个人 Paseo 插件的开源仓库。

## 输入框增强试用版

「Paseo Composer Trial」提供行内技能和图片引用。试用版使用独立应用标识、设备偏好和本机 daemon，数据位于 `~/Library/Application Support/Paseo Composer Trial/`。

### 构建和安装

在 macOS 上使用 Node.js 22 或更高版本。传入一个新的绝对路径，脚本会获取固定版本的 Paseo、应用改动并构建本机 `.app`。

```bash
./scripts/build-macos-trial.sh /absolute/path/to/new-trial-checkout
```

1. 打开脚本输出位置的 `Paseo Composer Trial.app`。
2. 在试用版的设置中进入「插件」，从插件来源安装应用包内的 `Contents/Resources/composer-enhancement-plugin`。粘贴该目录的绝对路径，如果安装表单提示启用插件，在同一表单中启用。
3. 在「输入框增强」插件设置中分别切换行内技能和行内图片。总开关在试用版的插件列表里。

### 试用

- 用 `/` 或 `$` 选择当前 Agent 的技能。用 `@` 搜工作区文件。
- 在草稿里的不同位置粘贴、选择或拖入图片。正文和上方缩略图都可以删除相应图片。
- 带着现有草稿分别切换两项增强，再停用插件，检查正文和待发送附件。

验收细节和反馈入口见 [规格 #1](https://github.com/LC-86/Paseo-Plugins/issues/1)。

插件和构建脚本采用 [MIT 许可证](LICENSE)。Paseo 源码补丁沿用 [Paseo 许可证](LICENSE-PASEO)。

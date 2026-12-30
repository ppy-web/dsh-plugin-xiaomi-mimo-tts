![dsh-xiaomi-tts](assets/social.webp)

<h1 align="center">音色工坊 · dsh-xiaomi-tts</h1>

<p align="center">
  <a href="https://awesome-dsh-plugin.com"><img src="https://awesome-dsh-plugin.com/badge.svg" alt="awesome · DSH plugin"></a>
  <a href="https://www.npmjs.com/package/dsh-xiaomi-tts"><img src="https://img.shields.io/npm/v/dsh-xiaomi-tts.svg" alt="npm version"></a>
  <img src="https://img.shields.io/badge/Xiaomi-MiMo-ff6900?logo=xiaomi&amp;logoColor=white" alt="Xiaomi MiMo">
  <img src="https://img.shields.io/badge/Doubao-Seed_TTS-3B73FF" alt="Doubao Seed TTS">
  <img src="https://img.shields.io/badge/Fish-Audio_TTS-1F88E5" alt="Fish Audio TTS">
  <img src="https://img.shields.io/badge/Breeze-Blue_TTS-10B5A0" alt="Breeze Blue TTS">
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&amp;logo=deepseek&amp;logoColor=white" alt="deepseek-harness"></a>
</p>

> 小米 MiMo、豆包语音、Fish Audio 鱼声、BreezeBlue、本地 MOSS 与浏览器语音 — 音色随心配，支持连接 10+ 语音引擎，涵盖流式朗读、实时字幕响应球、趣味音效、多角色录音棚（`/director` 有声剧合成）及桌宠、听书、QQ Bot、AI Passport 联动

## 🎨 [在线预览](https://ppy-web.github.io/dsh-plugin-xiaomi-mimo-tts)

<p align="center">
  <a href="https://ppy-web.github.io/dsh-plugin-xiaomi-mimo-tts"><img src="assets/preview-button-zh.svg" alt="在线预览插件效果" width="300" height="64"></a>
</p>

 [观看演示视频→](https://www.bilibili.com/video/BV1iWCHzEEr5/)

> QQ 群 交流·建议：
>
> ```text
> 1104616387
> ```

## ✨ 功能

- **流式朗读与智能过滤**：一键朗读、自动播报，自动跳过网址、文件路径、代码块与公式，省流又顺耳；
- **云端和本地音色**可选小米 MiMo 预置音色与音色设计、豆包语音 2.0 和 3.0、Fish Audio S3 Pro、Breeze TTS 2 多语言模型。支持浏览器本地语音、MOSS-Nano 和外部服务商适配器。
- **实时通话默认关闭**。需要时在「实时通话」开启并保存。只想让角色留在桌面上，可以单独开启「陪伴模式」，不会启用麦克风。
- **多角色「录音棚」与 `/director` 导演模式**：跨剧本共享多引擎角色库，支持积木卡片与纯文本剧本互转、逐句连播审听、后台断点续录导出完整 WAV 有声剧；对话中输入 `/director` 上传文章、小说或文案即可编排并录制；
- **个性化**默认开启全息闪卡、音色头像风格和朗读按钮波形。还可独立配置实时字幕、响应球、音效和宿主事件提醒。
- **语音朗读、识别与音频仓库**：向宿主注册小米、豆包、Fish Audio 鱼声、Breeze 朗读服务，以及小米、豆包、Fish Audio 鱼声云端 ASR 供宿主与 AI Passport 选用，支持避让宿主朗读、语速/音量/朗读范围调节与音频历史筛选回放、下载；
- **丰富插件生态联动**：支持桌面宠物、小说听书、音乐播放器避让、音频响应频谱、移动端 `dsh-Go`、QQ Bot 传声筒与 AI Passport 随身语音终端。

## 🚀 安装与使用

需要 DSH `>=0.4.0-0`（含 `0.4.0` 预发布版）和 Node.js `^24.22.3 || >=26.13.1`。

- 直接在 DSH 插件管理面板搜索 `dsh-xiaomi-tts` 安装；

- 安装[插件市场](https://awesome-dsh-plugin.com)后搜索 `xiaomi-mimo-tts`。

- Web 端可使用命令：

    ```bash
    # 安装稳定版
    dsh plugin --profile web add dsh-xiaomi-tts@latest

    # 安装预发布预览版（含最新录音棚等抢先特性）
    dsh plugin --profile web add dsh-xiaomi-tts@next
    ```

- 卸载：

  ```bash
  dsh plugin --profile web remove dsh-xiaomi-tts
  ```

快速设置：

1. 从 DSH 插件详情或侧栏打开「音色工坊 → 服务商配置」，填写并保存 [小米 MiMo](https://mimo.mi.com/platform/console/api-keys)、[豆包语音](https://console.volcengine.com/speech/new/setting/apikeys?projectName=default)、[Fish Audio](https://fish.audio/?aff=EYEI4TKZPE26I) 或 [Breeze](https://breezeblue.ai/zh?code=JHKLSJ) 的 API Key。默认使用小米，Breeze 需要先开启。
2. 在「声音与试听」选择模型。点音色行右侧的播放按钮可先听效果，点名称选用，搜索框旁的 ID 按钮可复制所选音色的标识。修改试听文本、语音指令或声音标签，满意后保存。
3. 想试豆包 3.0，可在「豆包语音 → 标准 3.0」选择「团子 3.0」，用 `[开心]早上好！[轻笑]今天想听点什么？` 试听。需要已开通 3.0 的语音 API Key。插件内置 [69 个专属音色](https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh)，支持[双向流式合成的 36 组中英标签](https://docs.volcengine.com/docs/doubao-voice/audio-emotion-tag-inline-best-practices?lang=zh)。标准 2.0、复刻 2.0 和标准 3.0 分别记住音色。
4. 「总览」可切换自动播报、调整语速和音量。在「最近的录音」同时展开录音棚和资料馆，查看录制任务或回放历史音频。多角色剧本可在「录音棚」编排，也可在对话里输入 `/director`。
5. 稳定使用 Breeze 需要科学上网，推荐 [✈️𝘾𝙤𝙠𝙚𝘾𝙡𝙤𝙪𝙙](https://vip.ih004.com/#/register?code=UHKslrCy)。

> [!NOTE]
> 项目中的部分外链含有邀请码。使用带邀请码的链接注册服务，作者可能会获得积分等收益；你也可以自行访问官网或去除邀请参数后注册，请按需自主选择使用。

## 📖 用户手册

配置要点、录音棚、语音识别与各组件详细使用说明见[用户手册](https://ppy-web.github.io/dsh-plugin-xiaomi-mimo-tts/#manual)（仓库内源码见 [handbook.md](handbook.md)）。

## 🔌 插件联动

本插件向外部提供查询和调用接口，完整接入方式见[开放能力接口文档](open-api.md)。

- **浏览器插件**：通过 `ctx.xiaomiMimoTts.play(text)` 在当前页面播放，使用 `stop()` 停止，支持通过 `getPcmPlaybackSource()` 读取流式 PCM 分析节点。
- **宿主插件**：注入 `speechSynthesis` / `speechStudio`，通过 `ctx.speechSynthesis` 查询能力、合成或导出音频，也可注册交付渠道或外部语音服务商。
- **DSH Agent** 工具统一使用 `vs_tts_` 前缀。升级时，请按[工具名称对照表](open-api.md#工具名称迁移)更新自定义预设、技能、脚本和工具权限中的旧名称。
  - **主动来电**　开启实时通话和「允许 Agent 主动来电」后，可用 `vs_tts_call` 发起来电。必填的 `reason` 是来电事由，可选的 `opening` 是接听后的问候语。
  - **语音合成与发送**　挂载 `dsh-xiaomi-tts/speech-agent` 后，用 `vs_tts_speak` 发送语音、`vs_tts_synthesize` 导出音频、`vs_tts_speech_mode` 管理会话自动朗读。
  - **录音棚**　输入 `/director` 或挂载 `dsh-xiaomi-tts/studio-agent`，可用 `vs_tts_inspect` 查看资源，`vs_tts_save_role` 保存角色，`vs_tts_save_script` 和 `vs_tts_import_script` 保存或导入剧本，`vs_tts_task_control` 管理录制任务。
  - **QQ 语音助手**　在 QQ 对话中，可用 `vs_tts_qqbot_voice` 选音色、`vs_tts_qqbot_memory` 管理记忆、`vs_tts_qqbot_search_meme` 和 `vs_tts_qqbot_send_meme` 搜索和发送表情包。
- **外部程序或设备**：配置 `openApiToken` 后，通过 HTTP 查询能力、导出音频、管理录音棚（`/open-studio`）并使用限时 URL 下载。

- [dsh-whale-musume · 元气鲸鱼娘桌宠](https://github.com/Sutera-Diffusus/dsh-whale-musume#readme) 支持互动气泡播报 `已联动`
- [dsh-pet · 蓝色大肥鱼桌宠](https://github.com/PC2005-cloud/dsh-pet#readme) 支持播报碎碎念，闲聊消息 `已联动`
- [dsh-qqbot · 腾讯官方QQ机器人](https://github.com/tencent-connect/dsh-qqbot#readme) 支持向 QQ 推送语音和表情包 `已联动`
- [dsh-meme · DSH 表情包](https://github.com/yyh-001/dsh-meme#readme) 先启用「QQ Bot 传声筒」组件，在「开放与连接 → 插件联动 → 表情包设置」管理 QQ 鲸鱼娘的表情包开关和图库。安装 dsh-meme 后自动接入，未安装时支持从 [dsh-meme-packs](https://github.com/yyh-001/dsh-meme-packs) 按需一键下载 `已联动`
- [dsh-novel · 小说阅读与听书](https://github.com/xrn1997/dsh-novel#readme) 使用本插件朗读里面的小说 `已联动`
- [dsh-music-panel · 音乐播放器](https://github.com/Aliboder/dsh-music-panel) 播报时可以自动降低播放器的音量 `已适配`
- [dsh-Go · dsh 移动端移植](https://github.com/ccch1mneyyy/dsh-Go) 在移动端也可使用本插件 `已适配`
- [dsh-audio-reactive · 音频响应](https://github.com/ppy-web/dsh-audio-reactive) 随流式播报显示跳动的频谱背景 `已适配`
- [dsh-speech-provider-adapter · 服务商适配器](https://github.com/ppy-web/dsh-speech-provider-adapter#readme) 接入你想要的语音服务商 `已适配`
- [WhaleTalk Passport · 鲸语通行证](https://github.com/ppy-web/whaletalk-passport#readme) 支持 AI Passport 硬件与免硬件鲸语 Android App（[下载 APK](https://github.com/ppy-web/whaletalk-passport/releases/latest)），和你的鲸鱼娘实时语音对话 `已联动`
- [LivLiv Player · 2.5D 角色播放器](https://github.com/livliv-dev/player#readme) 实时通话与陪伴模式使用其驱动 `.livliv` 半身/全身角色形象、口型同步与互动表情动作 `已联动`

一个简单的调用示例：

```ts
import type { XiaomiMimoTtsService } from 'dsh-xiaomi-tts/client-api'

const tts = ctx.get('xiaomiMimoTts') as XiaomiMimoTtsService | undefined
tts?.play('欢迎回来')
// tts?.stop()
```

## 🔒 隐私

- API Key 由 DSH Host 保存，浏览器只读取配置状态；内置云端服务商均由 Host 代理，文本和音色 ID 仅提交给所选服务商，费用按服务商政策计算。
- 本地语音使用 Web Speech API 或本机部署的 MOSS 服务；浏览器在线音色可能向其语音服务发送文本。
- 资料馆将朗读与试听音频保存在宿主的 `~/.dsh-xiaomi-tts/archive/`，最多 300 条 / 512 MB，支持检索、回放和下载。浏览器本地语音无法导出。录音棚角色、剧本与成品 WAV 存储在本地 `~/.dsh-xiaomi-tts/studio/`，上限 1 GB。

## 🛠️ 开发

```bash
pnpm install --frozen-lockfile
pnpm dev          # 设置预览
pnpm build        # 构建插件
pnpm typecheck
pnpm test
pnpm dev:build    # 构建预览
pnpm pack:check   # 检查打包内容
```

<a href="https://www.star-history.com/?repos=ppy-web%2Fdsh-plugin-xiaomi-mimo-tts&type=timeline&logscale=&legend=bottom-right">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=ppy-web/dsh-plugin-xiaomi-mimo-tts&type=timeline&theme=dark&legend=bottom-right" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=ppy-web/dsh-plugin-xiaomi-mimo-tts&type=timeline&legend=bottom-right" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=ppy-web/dsh-plugin-xiaomi-mimo-tts&type=timeline&legend=bottom-right" />
 </picture>
</a>

# 历史修复审计清单

基线：`main` 的 `df17273`。候选提交按标题匹配 `fix`、`bug`、`修复`、`修正` 或 `解决`，因此可能包含误报，也无法覆盖标题未标明修复的提交。一个提交可能包含多个 bug；“部分”仅表示列出的行为已有生成式或穷举验证（也可能来自基线），不表示该提交的全部行为已覆盖。

具体测试参见 [invariants.test.mjs](../test/invariants.test.mjs)、[concise-properties.test.mjs](../test/concise-properties.test.mjs)、[host-collector-properties.test.mjs](../test/host-collector-properties.test.mjs)、[pet-collector-properties.test.mjs](../test/pet-collector-properties.test.mjs)、[provider-properties.test.mjs](../test/provider-properties.test.mjs)、[speech-agent-properties.test.mjs](../test/speech-agent-properties.test.mjs)、[doubao-handshake-properties.test.mjs](../test/doubao-handshake-properties.test.mjs)、[xiaomi-transport-properties.test.mjs](../test/xiaomi-transport-properties.test.mjs)、[xiaomi-stream-cleanup-properties.test.mjs](../test/xiaomi-stream-cleanup-properties.test.mjs)、[http-body-properties.test.mjs](../test/http-body-properties.test.mjs)、[pcm-queue-properties.test.mjs](../test/pcm-queue-properties.test.mjs)、[asr-response-properties.test.mjs](../test/asr-response-properties.test.mjs)、[moss-response-properties.test.mjs](../test/moss-response-properties.test.mjs)、[provider-response-properties.test.mjs](../test/provider-response-properties.test.mjs)、[abortable-queue.test.mjs](../test/abortable-queue.test.mjs)、[qqbot-identity-properties.test.mjs](../test/qqbot-identity-properties.test.mjs)、[session-speech.test.mjs](../test/session-speech.test.mjs)、[realtime-speech-session.test.mjs](../test/realtime-speech-session.test.mjs)、[playback-state.test.mjs](../test/playback-state.test.mjs)、[reading-captions.test.mjs](../test/reading-captions.test.mjs)、[duplex-playback.test.mjs](../test/duplex-playback.test.mjs)、[external-provider.test.mjs](../test/external-provider.test.mjs)、[open-api.test.mjs](../test/open-api.test.mjs) 和 [tab-audio-focus.test.mjs](../test/tab-audio-focus.test.mjs)，推导与反例参见 [verification.md](verification.md)。未审计不代表缺少现有的示例测试。

另见 [text-normalization-properties.test.mjs](../test/text-normalization-properties.test.mjs)、[plain-speech-cache.test.mjs](../test/plain-speech-cache.test.mjs)、[realtime-plain-properties.test.mjs](../test/realtime-plain-properties.test.mjs)、[live-speech-controller.test.mjs](../test/live-speech-controller.test.mjs)、[playback-lifecycle-properties.test.mjs](../test/playback-lifecycle-properties.test.mjs)、[pcm-progress-properties.test.mjs](../test/pcm-progress-properties.test.mjs)、[feature-guide-lifecycle.test.mjs](../test/feature-guide-lifecycle.test.mjs)、[external-selection.test.mjs](../test/external-selection.test.mjs)、[windows-profile-cleanup.test.mjs](../test/windows-profile-cleanup.test.mjs)、[markup-properties.test.mjs](../test/markup-properties.test.mjs)、[orb-webgl-properties.test.mjs](../test/orb-webgl-properties.test.mjs)、[smart-scope-properties.test.mjs](../test/smart-scope-properties.test.mjs)、[announcement-voice-design.test.mjs](../test/announcement-voice-design.test.mjs)、[accordion-viewport-properties.test.mjs](../test/accordion-viewport-properties.test.mjs)、[automatic-playback-properties.test.mjs](../test/automatic-playback-properties.test.mjs) 和 [minimal-mode.test.mjs](../test/minimal-mode.test.mjs)。

| 提交 | 标题 | 属性测试审计 |
| --- | --- | --- |
| `67e4e52` | fix(dev): 调整预览页 Live2D 默认显示 | 待审计 |
| `770d993` | fix: 修复鱼声流式 WAV 占位长度导致 QQ SILK 编码失败 | 部分：WAV 占位长度、零长度块和尾随元数据 |
| `54caa9d` | fix(ui): 补齐 DeepSeek 借力宿主朗读后的录音棚跳转与提示文案 | 待审计 |
| `1577052` | fix(ui): 音色头像改为随主包加载，避免分包加载失败 | 待审计 |
| `3abdabb` | fix(shared): 限制录音棚角色匹配的正则回溯 | 部分：角色名称空白与分隔符等价性 |
| `fb07908` | fix(ui): 恢复安装和升级后的版本提醒 | 部分：生成安装、升级、偏好禁用、延迟准备、手动触发和关闭序列，检查提醒与持久化 |
| `6f7844f` | fix(ui): 修复音色头像恢复并精简示例卡片 | 待审计 |
| `f737c87` | fix(chat): 修复 QQ 插话后语音无法恢复发送 | 部分：多次撤销和重新放行时旧任务取消、新任务可发送 |
| `96b2b8c` | fix(qqbot): 修复传声筒验票放行、全局监听与数据目录兼容 (#56) | 部分：身份映射歧义与缓存刷新、数据目录回退；全局监听待审计 |
| `9f9ee40` | fix(open-api): 为开放接口路由声明匿名宿主访问以交由令牌鉴权 | 部分：生成令牌与同源鉴权；匿名宿主路由由现有示例测试覆盖 |
| `cff5633` | fix(ui): 优化录音棚工具栏布局、容器高度与模式切换边框 | 待审计 |
| `1196136` | feat(ui): polish panel loading state, add storyteller preset, reopen feature guide on toggle, and fix button styles | 待审计 |
| `ed30bb0` | fix(api): 完善语音接口校验与会话清理 | 部分：生成响应限额、PCM 背压、小米/Fish ASR 和供应商取消错误，并验证存活的旧 QQ 锁及更替后的锁不会被陈旧清理移除；其他路径待审计 |
| `fd58021` | style(ui): 精简设置样式并修复窄屏历史布局 | 待审计 |
| `6f70f32` | fix(ui): 保留保存期间的新编辑并减少设置刷新 | 部分：保存期间的新编辑保留；刷新行为待审计 |
| `75c6823` | fix(api): 实时同步密钥状态并避免无关设置打断朗读 | 部分：生成无关设置组合验证宿主及双工朗读不中断；密钥状态同步待审计 |
| `3a35d05` | fix(ui): 移除语音朗读页的重复字幕开关 | 部分：基线测试穷举四种界面开关的 16 种组合，验证朗读页没有重复字幕入口且个性化页保留入口 |
| `7cdb380` | fix(chat): 修复 PCM 暂停时音频和字幕继续播放 | 部分：暂停音量、字幕冻结、PCM 进度与缓冲溢出恢复；延迟音频提示等其他并发路径待审计 |
| `fb0399d` | fix(shared): 修复响应球构建与文本解析风险 | 部分：生成引用定义前缀与 WebGL 编译清理失败路径；文件名匹配和打包路径待审计 |
| `99093b5` | fix(ui): 修复窄屏布局溢出 | 待审计 |
| `2ea1643` | fix(chat): QQ 按需语音送达后默认结束回复 | 部分：生成送达成功、失败、文字回复选项和非 QQ 适配器组合；自动朗读等路径待审计 |
| `c8dbecb` | fix(shared): 优化朗读文本过滤与断句 | 部分：代码块屏蔽；其余过滤与断句待审计 |
| `a45b46f` | fix(shared): 修复联动播报未使用所选音色设计 | 部分：生成音色描述、指令、音量、语速和文本上限组合，检查分段与完整播放；其余并发路径待审计 |
| `fd9e1d5` | fix(tts): 优化精简朗读性能并优先保留尾段 | 部分：生成尾段、遗漏条件和 Unicode 长度边界；其余选择策略待审计 |
| `01f695a` | fix(ui): 修复 Passport 文案中的 DSH 拼写 | 待审计 |
| `2519485` | fix(ui): 调整 Passport 配置项顺序和按钮布局 | 待审计 |
| `ce081bc` | fix(desktop): 适配桌面端外部供应商音色保存 | 部分：生成来源、Fetch Site 和桌面标记的组合，验证拒绝请求不改变供应商状态及桌面音色保存 |
| `0814705` | fix(ui): 完善供应商入口并保留草稿模型声音标签 | 待审计 |
| `aa9afe1` | fix(ui): 修复折叠设置区调整尺寸时的观察循环 | 部分：生成尺寸变化批次，验证观察器回调不直接写布局、帧内合并及关闭后清理 |
| `1f55208` | fix(dev): 限定预览链接样式以避免影响插件界面 | 待审计 |
| `45864e7` | fix(conversation): 将朗读提示改为悬浮显示以保持宿主布局 | 待审计 |
| `b6ab115` | fix(ui): 修复三供应商切换翻转并更新 Breeze Blue 名称 | 待审计 |
| `b43fe21` | Merge pull request #54 from ppy-web/dependabot/npm_and_yarn/js-yaml-5.5.0 | 待审计 |
| `281b7b0` | fix(shared): 修复配对码随机偏差与 YAML 升级兼容性 | 部分：配对码均匀性；YAML 升级兼容性待审计 |
| `fb746ee` | fix(ui): 适配窄屏详情按钮与密钥气泡 | 待审计 |
| `5158e82` | fix(shared): 修复密钥读取和跨供应商语音参数 | 部分：生成未知配置、密钥读取和四供应商完整音频语速；拆分朗读等路径待审计 |
| `f2f64d4` | fix(ui): 声音标签改为输入框下方的可折叠面板 | 待审计 |
| `8178e76` | fix(speech): 语音送达后不再解释未补正文 | 部分：生成 QQ 送达成功后的轮次结束与空工具输出；提示文案及模型行为待审计 |
| `902a536` | fix(chat): 修复 QQ 自动语音下的表情触发 | 待审计 |
| `2fc6b89` | fix(api): 避免聊天请求改写影响小米语音 | 部分：生成流式、完整、取消和上游失败请求，验证全局聊天 fetch 隔离 |
| `3ed8a29` | feat(breeze): 接入 Breeze TTS 与声音标签 | 待审计 |
| `5c6e788` | fix(chat): 修复 QQ 语音路由并收紧鲸鱼娘回复 | 部分：原发送器优先路由已由当前的 QQ 放行桥接替代；生成放行、桥接存在与失败组合，检查发送路径和失败不改走其他路径 |
| `787e984` | fix(ui): 适配精简后的开关音效和音量试听资源 | 待审计 |
| `f6d6a66` | fix(chat): 优化 QQ 鲸鱼娘接话并减少重复饭梗 | 待审计 |
| `36ca52d` | fix(dev): 修复 Windows 清理插件链接时等待确认 | 部分：生成一项或两项插件目录联接、目标深度与内容，验证及时结束且目标和无关文件保留 |
| `8e78b17` | fix(conversation): 修复流式朗读在正文结束后重复播放 | 部分：云端与本地增量朗读在取消及迟到完成后不重复启动 |
| `3fe5e0f` | fix(shared): 分离语音风格并补齐豆包请求指令 | 部分：生成小米风格组合与豆包会话参数；设置界面行为待审计 |
| `934deee` | fix(ui): 精简插件详情并直达在线使用手册 | 待审计 |
| `070cde7` | fix(ui): 修复启用引导未居中显示为弹窗 | 待审计 |
| `29ecb85` | fix(ui): 同步极简模式并优化音频历史操作 | 部分：生成订阅、本地写入、跨页面更新与存储失败恢复序列；音频历史操作待审计 |
| `8de2961` | fix(api): 支持豆包 Agent Plan 语音线路 | 部分：生成两种密钥和握手状态的线路选择、重试及正文去重；超时、取消等其他路径待审计 |
| `c874efb` | fix(ui): 修复已保存提示与操作按钮错行 | 待审计 |
| `7484e43` | fix(chat): 修复播报来源同步销毁时的清理异常 | 部分：生成同步、异步和失败的销毁时序；宿主生命周期其他路径待审计 |
| `ce39b25` | fix(chat): 修复桌宠插件缺失时持续轮询 | 部分：生成 404、重启和其他 HTTP 错误的退避路径；其余轮询行为待审计 |
| `1728439` | release: prepare dsh-xiaomi-tts 4.2.2 | 待审计 |
| `958ef69` | 🐞 fix: 恢复截图声明文件 | 待审计 |
| `b929700` | chore(dev): 精简项目结构并清理冗余文件 | 待审计 |
| `60ea9d4` | fix(ui): 修复手风琴滚动到底后无法滚动外层 | 待审计 |
| `3640f23` | feat(ui): 增加播报台与多来源语音联动 | 待审计 |
| `7082cf9` | fix(chat): 修复多个 DSH 页面同时播放音频 | 部分：延迟存储事件下页面音频所有权唯一性 |
| `2b1f80a` | fix(shared): 修复引号断句和本地流式播报启动门槛 (#49) | 部分：引号断句与流式启动门槛 |
| `38d534e` | fix(ui): 默认关闭鲸鱼娘组件并支持按需启用 | 待审计 |
| `07a3fac` | fix(ui): 修复宿主音效开关图标变形和重复显示 | 待审计 |
| `0930ced` | fix: 导出 MIN_TTS_STREAM_CHARACTERS 供测试使用 | 待审计 |
| `24db1e9` | refactor: 重构代码结构,优化模块组织 | 待审计 |
| `c8e2947` | fix(conversation): 修复语音切片和播放状态及失败兜底 | 部分：取消队列与延迟回调隔离；切片和失败兜底待审计 |
| `f2140ae` | 🐞 fix: 优化智能模式的朗读体验 | 部分：生成流式单词和小数的前缀，验证不提前切片、最终输出不重复；其他智能模式行为待审计 |
| `6867630` | fix: restore smart live playback outro | 部分：生成流式回复、未读长度边界和结束提示选择；其他播放路径待审计 |
| `6f21a59` | 🐞 fix: 优化skill发送图片频率 | 待审计 |
| `02a240c` | ✨ feat: 版本升级 问题修复 | 待审计 |
| `8467128` | Feat/audio history (#48) | 待审计 |
| `8b96891` | fix: remove stale whale girl test assertions | 待审计 |
| `7ef4e7c` | fix: clean desktop local plugin links | 部分：生成多个 profile 的插件联接与目录层级，验证指定 profile 的链接移除且其他 profile 和链接目标保留 |
| `ece198b` | 🐞 fix: 修复过滤器 | 部分：生成中文正文与长破折号组合，检查停顿及相邻正文保留 |
| `67dbc35` | fix: include code language dependency in preview build | 待审计 |
| `3dd783e` | fix: define supported DSH version in package test | 待审计 |
| `4234d78` | fix: repair lockfile and localize preview metadata | 待审计 |
| `96717bc` | fix(security): restrict workflow token and normalize URLs safely | 部分：尾随斜杠规范化；工作流权限待审计 |
| `93ff222` | fix: isolate preview-only assets | 待审计 |
| `1f7055c` | chore(deps): align DSH dependencies to 0.1.5-rc.2 (#23) | 待审计 |
| `8d1c305` | fix(dsh): migrate Xiaomi TTS plugin to 0.1.5-rc.1 | 待审计 |
| `87d4162` | Codex/sound effects room (#10) | 待审计 |
| `ce15d88` | 🐞 fix: fix md | 待审计 |
| `6dec55b` | fix: make release tarball installable | 待审计 |
| `5c78363` | Codex/settings UI preview (#8) | 待审计 |
| `7a803da` | Codex/settings UI preview (#7) | 待审计 |
| `aac2a66` | fix:  完善Linux/macOS卸载体验 | 待审计 |
| `b1af78f` | fix(ci): validate DSH combo client bundles | 待审计 |
| `fd898ba` | fix(ci): support DSH 0.1.2-rc.1 combo bundle URLs in smoke test | 待审计 |
| `d4e7351` | fix: support current DSH release lines | 待审计 |
| `0a6514d` | feat: add debug logging build mode | 待审计 |
| `f3b60bf` | fix: restore runtime settings compatibility | 待审计 |
| `c531a80` | feat: 适配 dsh 新 Conversation 架构（破坏性变更） (#5) | 待审计 |
| `0ba6a66` | 🐞 fix: 修复断言 | 待审计 |
| `4415c4c` | 🐞 fix: 问题修复 | 待审计 |
| `b28afeb` | feat(filter): 优化过滤器。修复流式代码块泄漏，优化路径/性能，新增测试面板和 pnpm text | 部分：生成两种围栏、长度、代码内容和分片，验证未关闭代码不进入朗读、关闭后保留正文 |
| `5bf8ecc` | fix: include compiled shared bundle | 待审计 |
| `8051119` | fix: stabilize live TTS playback controls | 待审计 |
| `51b748c` | fix: isolate TTS playback across sessions | 部分：生成切换会话后的旧请求、浏览器语音回调、旧操作及同步重入，验证不干扰替换播放 |
| `4914079` | 🐞 fix: 修复流式播放下同turn正文step输出竟态打断的问题，更新readme | 部分：生成同轮多步骤和正文，检查云端待完成请求与系统朗读不被中断且文本按序交付 |
| `65abb7a` | fix: 避免 GitHub 安装触发发布校验 | 待审计 |
| `b00a499` | fix: 避免 GitHub 安装触发重复构建授权 | 待审计 |
| `dc5f4c2` | fix: 修复自动播放时序并升级至 2.0.2 | 部分：生成会话状态与本轮回复的不同到达顺序、连续轮次和快照回退，验证自动播放领取及去重 |
| `c689e10` | fix: 避免历史消息自动播放 | 部分：生成历史消息、运行中接入及不同会话和消息 ID，并用已观察轮次阻止旧快照被领取 |
| `b0b85fe` | 修复无法自动播放的问题 | 待审计 |
| `fa2b26c` | feat: 完善 Xiaomi MiMo TTS 插件 Web 集成 | 待审计 |

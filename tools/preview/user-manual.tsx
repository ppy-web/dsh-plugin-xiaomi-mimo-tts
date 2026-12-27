import { useEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import type { PreviewLocale } from './preview-copy.js'
import { DocumentPage } from './document-page.js'
import type { ManualCopy } from './document-page.js'
import { XIAOMI_GUIDE } from './xiaomi-guide.js'
import { DOUBAO_GUIDE } from './doubao-guide.js'
import { FISH_GUIDE } from './fish-guide.js'
import { BREEZE_GUIDE } from './breeze-guide.js'
import { QQBOT_GUIDE } from './qqbot-guide.js'
import { PASSPORT_GUIDE } from './passport-guide.js'
import './manual-tabs.css'

export type ManualGuideId = 'manual' | 'xiaomi' | 'doubao' | 'fish' | 'breeze' | 'qqbot' | 'passport'

const MANUAL_COPY: Record<PreviewLocale, ManualCopy> = {
  zh: {
    title: '把鲸鱼娘调成你喜欢的样子',
    intro: '按使用顺序了解语音配置、自动朗读与播放操作。小米、豆包、Fish Audio、Breeze、QQBot 与 AI Passport 接入教程可在上方标签栏切换查看。所有安装和连接操作均在真实 DSH 中执行；本预览不修改 DSH，也不连接机器人或设备。',
    toc: '目录',
    sections: [
      {
        id: 'manual-start',
        links: [{ label: '小米 MiMo 接入教程', href: '#xiaomi' }, { label: '豆包语音接入教程', href: '#doubao' }, { label: 'Fish Audio 接入教程', href: '#fish' }, { label: 'Breeze 接入教程', href: '#breeze' }, { label: 'QQBot 接入教程', href: '#qqbot' }, { label: 'AI Passport 接入教程', href: '#passport' }],
        title: '01 · 开始使用',
        summary: '先启用并选择语音服务商，保存密钥，再选择模型和音色试听。',
        items: [
          { label: '功能入口', detail: '手机上用底部横向导航，轻点“更多”打开其余页面。电脑上用左侧导航，面板收窄后悬停或聚焦图标可查看名称。顶部能搜索页面和设置，按 Esc 清空搜索。右上角的 QQ 图标可打开交流群二维码和群号。点信息按钮、悬停或用键盘聚焦可以查看说明。' },
          { label: '推荐顺序', detail: '在真实 DSH 中打开“服务商”，点对应行的“配置”并保存 API Key。再到“音色设置”选择服务商、模型和音色试听。满意后保存语音与来源设置。试听可使用音色草稿，QQ 联动使用已保存配置。' },
        ],
      },
      {
        id: 'manual-switches',
        title: '02 · 总览与快捷控制',
        summary: '总览显示当前声音、朗读范围、音量和语速。',
        items: [
          { label: '实时通话', detail: '默认关闭。需要时在“总览”开启并保存，再从输入框的电话图标拨号。只想显示角色时，在“实时通话 → 通话窗口”单独打开“陪伴模式”，不会启动麦克风。' },
          { label: '快捷控制', detail: '经典模式显示角色控制卡，点卡片可切换自动播报、实时通话、音效或语音服务商。极简模式下显示紧凑开关和服务商选择行。' },
          { label: '最近的录音', detail: '按时间查看最近三条录音棚成品和资料馆音频，或按来源展开录音和任务。极简模式下，有录音或待处理任务时才显示这一区域。录音棚与资料馆位于“创作”分组。' },
          { label: '语音播报', detail: '自动播报默认关闭。可在“语音播报”调整朗读范围和提醒来源。打开后会尝试自动朗读助手的新回复。浏览器可能要求先手动播放一次。' },
          { label: '音效', detail: '默认关闭。在“偏好设置 → 音效库”中可调整音效包、范围和音量。' },
          { label: 'QQ 语音发送', detail: '先启用“QQ Bot 传声筒”，再到“连接与扩展 → 插件联动”打开 QQ Bot 并保存。此开关独立于浏览器自动播报和音效。' },
        ],
      },
      {
        id: 'manual-api-key',
        title: '03 · API Key',
        summary: '密钥只在点击“保存”时写入 DSH。',
        items: [
          { label: '服务商与获取 API Key', detail: '在“服务商”页开启引擎，点“配置”编辑密钥。在“音色设置”切换朗读服务商。小米始终开启，其余服务商可按需开启或关闭。豆包和 Fish Audio 默认开启，Breeze 默认关闭。各服务商独立保存密钥和音色。' },
          { label: '密钥输入框', detail: '在密码框中输入当前服务商的新 API Key。输入内容会被隐藏；输入后不会立即保存。清空输入草稿不会修改已保存密钥。' },
          { label: '密钥状态', detail: '提示会区分读取中、未配置、格式已识别、格式异常、Host 状态不可用和待保存。格式识别不等于连接已验证；保存后请用“音色设置”确认。' },
        ],
      },
      {
        id: 'manual-console',
        title: '04 · 音色设置',
        summary: '控制音量、速度、模型、声音来源和本地兜底策略。',
        items: [
          { label: '当前声音', detail: '从“总览”快速试听，在“音色设置”选择模型、音色和指令。两个页面共用同一份语速、音量和声音草稿。' },
          { label: '服务商', detail: '点“管理服务商”进入“服务商”页，调整开关、密钥和本地语音策略。开启并保存 MOSS-Nano 后可切换浏览器与 MOSS，关闭后保留 MOSS 服务地址和音色配置。' },
          { label: '音量滑块', detail: '拖动或用键盘方向键调整语音音量。开启音效时，松开鼠标或完成键盘操作会用当前音效包试听。旁边的“恢复默认”按钮会把该项恢复为基础配置，恢复动作仍需点击“保存”。' },
          { label: '播放速度滑块', detail: '拖动或用键盘调整 0.5×–2.0× 速度。豆包在云端合成时应用语速，播放时保持 1×；小米 PCM 在本地调整速度，音高会随速度改变。' },
          { label: '模型与音色', detail: '小米提供预置音色与音色设计。豆包可选标准 2.0、复刻 2.0 与标准 3.0，分别保存音色。Fish Audio 默认使用 s3-pro-free。Breeze 可选中英双语、多语言或 TTS 2.6（双向流式）。搜索框旁的 ID 按钮可复制内置云端音色 ID。' },
          { label: '豆包 3.0', detail: '请先开通 3.0 模型权限，从专属列表选一个音色，例如“团子 3.0”。点“声音标签”可插入 [开心]、[轻笑]、[chuckles] 等标签，共有 19 种情绪和 17 种声音动作。' },
          { label: 'Voice Design 选择器与手动编辑', detail: '点击声音设计选择器，选择“自定义”或一个预设。选择自定义后可直接编辑音色描述文本框。' },
          { label: '语音指令与风格', detail: '小米、豆包标准合成与 Breeze 提供各自的风格预设，也可手动输入；三家的指令独立保存。小米内置音色默认不附加风格，非空指令优先于 presetStylePrompt；已有该项配置仅在指令留空时使用。Voice Design 仍保留音色描述。本地语音与豆包复刻使用默认表达。' },
          { label: '选择音色', detail: '按名称或特征筛选内置音色。用方向键、Home 和 End 浏览，点名称选择，点右侧播放按钮只试听。浏览器音色选择器显示语言及在线状态，关闭本地语音后会禁用。' },
          { label: '朗读范围', detail: '切片读首个语义段，省略较多时加一句收尾语。全文读完整正文，精简从完整正文中筛选重点原句。网页点读、自动播报、实时通话和 dsh-Go 采用同一范围。命中省流重播时沿用已有录音的范围。悬停、聚焦或点击卡片可查看各选项的提示说明。插件设置中选择后需保存，语音朗读页选择后立即保存。' },
          { label: '语音策略单选项', detail: '点击“云端优先”“本地优先”或“关闭本地”。云端使用当前选择的服务商；前两项决定云端与浏览器语音的兜底顺序，关闭本地语音后只使用云端。' },
          { label: '字段“恢复默认”按钮', detail: '带“已覆盖”标记的字段会出现“恢复默认”按钮。点击后只清除该字段的用户覆盖并回到基础值；它不会绕过底部保存，也不会影响其他字段。' },
        ],
      },
      {
        id: 'manual-reading',
        title: '自动朗读与回复偏好',
        summary: '宿主决定读哪些回复，插件决定每条回复读多长。',
        items: [
          { label: '独立语音朗读页', detail: '侧栏“语音朗读”展示宿主独立设置页，可调整自动播报、声音和朗读范围；需要 API Key、模型、语音指令或插件联动时，前往插件设置。' },
          { label: '全部回复 / 仅最终回答', detail: '宿主选择“全部回复”时，支持实时朗读的模型在生成过程中播放，其余回复完成后播放；选择“仅最终回答”时，等待回合结束，只读宿主确认的最终回复，再应用朗读范围。' },
          { label: '停止与切换', detail: '切换会话、中途打开已有对话或重新开启自动播报，不补播已有内容。切换宿主回复偏好会停止当前自动朗读，从下一轮生效；手动点击消息的朗读按钮仍按该消息与朗读范围执行。' },
          { label: '避免重复', detail: '已进入实时朗读队列的正文，结束后不会再次自动从头播放。手动朗读可重播；云端已经开始播放后失败，不会自动切换浏览器声音重读。' },
        ],
      },
      {
        id: 'manual-broadcast',
        title: '05 · 语音播报、实时通话与连接',
        summary: '分别管理播报来源、通话、宿主语音服务和插件联动。',
        items: [
          { label: '外部服务商', detail: '在“服务商”管理外部服务商接入。默认允许接入，关闭并保存后恢复内置服务商。' },
          { label: '通话外观', detail: '在“实时通话 → 通话窗口”选择形象、模型文件、沉浸模式和陪伴模式。预览随设置更新，不会拨号或打开麦克风。' },
          { label: 'Live2D 随机表情', detail: '默认开启。通话待机或陪伴空闲时，形象会随机展示模型自带的表情，间隔 12～24 秒。关闭后仍可轻点形象，或聚焦后按 Enter / 空格，依次触发表情和动作。' },
          { label: '语音输入避让', detail: '使用 DSH 官方语音输入时自动停止播报和音效，录音或转写结束后可正常播放新内容。' },
          { label: '宿主播报来源', detail: '提问卡片标题默认开启并跟随自动播报，只读当前题目标题；翻题、提交、关闭或切换会话时取消。首次开启不补播已有卡片，忙碌时跳过。审批提醒和后台任务结果默认关闭、独立于自动播报，只观察当前会话；审批处理或撤回后停止语音，后台任务仅播报观察到运行过程后的结束、失败或取消。宿主需提供相应服务。' },
          { label: 'dsh-meme 表情包', detail: '先启用“QQ Bot 传声筒”组件，再到“连接与扩展 → 插件联动”点“表情包设置”，管理表情包开关和图库。' },
          { label: '插件联动', detail: 'dsh-pet 默认关闭，dsh-whale-musume 语音接口默认开启，来源名称可跳转项目主页。QQ Bot 默认关闭：开启并保存后自动发送完整语音；关闭后保留按需语音。QQ 需要另行启用 QQ Bot 传声筒组件并在 QQ 中选择对应预设，完整流程见独立的 QQBot 接入教程。' },
          { label: '开放接口', detail: '在“连接与扩展 → 开放接口”管理访问令牌和 AI Passport 直出接口。令牌保存后生效。' },
          { label: '设备与宿主', detail: '在“连接与扩展”管理宿主朗读与识别服务、QQ Bot 和 AI Passport。QQ 的传声、音色、人设与记忆分组编辑，记忆按条保存。AI Passport 提供设备配对、会话与语音及高级参数。' },
          { label: '侧栏快捷入口', detail: '在“偏好设置 → 通用与数据”切换“挂载侧栏”时，工坊设置草稿会一起保存。切换极简模式立即生效。' },
          { label: '试听文本框', detail: '可输入最多 100 个字符，改完可立即试听。停笔约 0.6 秒或离开输入框时，当前浏览器会记住文案。清空后重新打开工坊可恢复默认问候。模型、声音、音量和速度可直接使用草稿，但新 API Key 必须先保存。' },
          { label: '再听一次', detail: '试听成功后，点“试听”右侧的“再听一次”可回放上次的音频。改字或切换音色后仍可回放。浏览器系统语音会按上次的文字、音色和语速重新朗读。' },
          { label: '下载与声音标签', detail: '直接下载已生成的 MP3 或 WAV，无需重新合成。浏览器系统语音无法下载，MOSS 音频支持下载。支持声音标签的模型会显示插入菜单，插入后最多 100 个字符。' },
          { label: '播放与停止', detail: '在总览或试听区点“试听”，准备或播放中再点可停止。状态栏显示来源和错误提示，包括密钥缺失、密钥被拒绝、限流、超时、本地音色不可用及浏览器播放限制。' },
        ],
        links: [{ label: 'QQ Bot 接入流程', href: '#qqbot' }],
      },
      {
        id: 'manual-sounds',
        title: '06 · 偏好设置与音效',
        summary: '为 DSH 的任务和点击动作选择 UI 音效。',
        items: [
          { label: '音效范围', detail: '在“偏好设置 → 音效库”中开启音效，选择全部、仅点击或仅任务音效。关闭再开启音效会保留范围、音量和音效包。' },
          { label: '音效音量', detail: '拖动滑块或使用方向键调节，完成操作时会试听当前音量。' },
          { label: '音效包按钮', detail: '点击一个音效包卡片选择它；再次点击当前卡片会播放一次点击提示音。也可用方向键、Home、End 在 12 个音效包之间移动。当前选项会显示选中状态。' },
          { label: '试听音效', detail: '点击“开始”“完成”“失败”“提醒”或“点击”试听对应声音。' },
          { label: '外观与字幕', detail: '全息闪卡、朗读按钮波形和音色头像风格默认开启。可在“偏好设置”单独关闭，也可以打开实时字幕或响应球。系统启用减少动态效果时，部分动画会改为静态显示。' },
        ],
      },
      {
        id: 'manual-actions',
        title: '07 · 录音、回放与保存',
        summary: '从总览继续近期录音，或直接进入录音棚和资料馆。',
        items: [
          { label: '帮助与关于', detail: '查看新功能、接入指南和源码，在“偏好设置 → 通用与数据”管理本地数据。' },
          { label: '录音棚', detail: '按标题、台词或角色搜索剧本，可粘贴或新建剧本，在积木卡片与纯文本间切换。用角色库分配声音，从任务与成品查看录制进度、试听和下载。' },
          { label: '资料馆', detail: '录音列表可独立滚动，按来源、状态或文本筛选后会回到顶部。展开录音查看文字，点播放后可暂停、拖动和下载。删除和清空都需确认，清空包含筛选隐藏的录音。宿主最多保存 300 条或 512 MB，浏览器存储最多 100 条或 100 MB。离开资料馆会停止回放。' },
          { label: '放弃修改', detail: '仅在有未保存的设置改动时显示。点击后丢弃草稿并恢复最近保存的设置。' },
          { label: '保存', detail: '底部“保存”提交跨页修改的工坊设置。若发生冲突或保存失败，请先处理提示。录音棚的剧本、角色和连接器配置单独保存。' },
        ],
      },
      {
        id: 'manual-troubleshooting',
        title: '08 · 试听与故障排查',
        summary: '先区分预览演示、浏览器语音和真实云端合成，再检查对应配置。',
        items: [
          { label: '预览页能验证什么', detail: '本页模拟保存、组件状态和云端合成，播放的是演示音频，不校验真实服务商权限或 QQ 连通性。真实云端和 QQ 发送请按独立接入教程在 DSH 中验证；浏览器本地语音可用于检查本机声音权限。' },
          { label: '密钥格式正确，云端仍失败', detail: '格式识别只检查密钥形式。在真实 DSH 保存密钥，选择“关闭本地”再试听，避免浏览器兜底掩盖云端失败。豆包还需开通对应模型、资源与音色；Agent Plan 使用专属 Key，Coding Plan 不含语音模型。' },
          { label: '浏览器不自动播放', detail: '先手动试听，检查权限、音量和输出设备，再确认已开启并保存自动播报。QQ 语音由宿主发送，请在 QQ 中单独验证。' },
          { label: '豆包实时朗读异常', detail: '真实 DSH 宿主需支持 WebSocket upgrade，反向代理需转发 Upgrade。仅最终回答模式会等待回合完成；停止当前朗读或切换会话后，不补播旧内容。' },
        ],
      },
      {
        id: 'manual-preview-tools',
        title: '09 · 预览导航与工具',
        summary: '这些控件只服务于本地预览，不属于插件设置。',
        items: [
          { label: '语言', detail: '顶部语言菜单提供中文和英文，切换语言时保留配置。' },
          { label: '主题', detail: '点击顶部的太阳或月亮图标切换浅色和深色主题，不改变设置值。' },
        ],
      },
    ],
    notes: [
      { title: '保存边界', body: '此页面仅供预览，所有修改（包括点击“保存”）都只作用于本地模拟状态，不会影响 DSH 设置。' },
      { title: '声音权限', body: '浏览器可能阻止自动播放或本地语音。遇到这种情况，请直接点击播放按钮，并检查浏览器和系统音频权限。' },
    ],
  },
  en: {
    title: 'Tune Whale Maid your way',
    intro: 'Set up speech and understand automatic reading and playback controls. Switch to the Xiaomi, Doubao, Fish Audio, Breeze, QQBot, and AI Passport guides from the tabs above. Perform setup in real DSH; this preview does not change DSH or connect bots or devices.',
    toc: 'Contents',
    sections: [
      {
        id: 'manual-start',
        links: [{ label: 'Xiaomi MiMo setup guide', href: '#xiaomi' }, { label: 'Doubao voice setup guide', href: '#doubao' }, { label: 'Fish Audio setup guide', href: '#fish' }, { label: 'Breeze setup guide', href: '#breeze' }, { label: 'QQBot setup guide', href: '#qqbot' }, { label: 'AI Passport setup guide', href: '#passport' }],
        title: '01 · Getting started',
        summary: 'Enable and select a speech provider, save its key, then choose a model and voice to preview.',
        items: [
          { label: 'Navigation', detail: 'On phones, use the bottom bar and tap More for other pages. On desktop, use the left rail. Hover over or focus an icon in a narrow panel to see its name. Search for pages and settings at the top. Escape clears the search. The QQ icon at the top right opens the group QR code and number. Hover over, focus, or tap an info button for details.' },
          { label: 'Getting started', detail: 'In DSH, open Providers, click Configure and save the API key. In Voice settings, choose a provider, model and voice, listen, then save your changes. Previews can use draft voices. QQ uses saved settings.' },
        ],
      },
      {
        id: 'manual-switches',
        title: '02 · Overview and quick controls',
        summary: 'See the current voice, read scope, volume and speed at a glance.',
        items: [
          { label: 'Voice calls', detail: 'Calls are off by default. Enable and save Voice calls in Overview, then use the phone icon in the composer. You can turn on Companion mode independently in the call window settings without using your microphone.' },
          { label: 'Quick controls', detail: 'In classic mode, use the character cards to toggle playback, calls or sounds, or pick a provider. Minimal mode uses switches and a provider selector.' },
          { label: 'Recent recordings', detail: 'Play the latest three studio and archive recordings or group them by source to see more clips and tasks. In minimal mode, this section appears when there are recordings or pending tasks.' },
          { label: 'Speech playback', detail: 'Automatic playback is off by default. Set reading scope and alerts on the Speech playback page. Enable it to read new assistant replies aloud. You may need to play audio manually once for browser permissions.' },
          { label: 'Sound effects', detail: 'Off by default. Choose a sound pack, scope and volume under Preferences → Sound library.' },
          { label: 'QQ voice delivery', detail: 'Enable QQ Bot Megaphone, turn on QQ Bot under Connections → Plugin integrations and save. This switch is independent of browser autoplay and sound effects.' },
        ],
      },
      {
        id: 'manual-api-key',
        title: '03 · API Key',
        summary: 'The key is written to DSH only when Save is clicked.',
        items: [
          { label: 'Provider and API key', detail: 'Enable a provider and click Configure to edit its key. Select the playback provider under Voice settings. Xiaomi is always on; Doubao and Fish Audio start on, while Breeze starts off. All optional providers can be enabled or disabled independently, and each keeps its own keys and voices.' },
          { label: 'Key input', detail: 'Enter the selected provider’s new key in the password field. It stays hidden and is not saved immediately. Erasing the draft leaves the saved key intact.' },
          { label: 'Key status', detail: 'The status distinguishes loading, missing, recognized format, unrecognized format, unavailable Host state, and unsaved changes. A recognized prefix is not a connection check; use Voice settings after saving.' },
        ],
      },
      {
        id: 'manual-console',
        title: '04 · Voice settings',
        summary: 'Control volume, speed, model, voice source, and local fallback.',
        items: [
          { label: 'Current voice', detail: 'Preview your current voice in Overview. Choose a model, voice and instructions in Voice settings. Both pages share the same draft volume, speed and voice.' },
          { label: 'Providers', detail: 'Select Manage providers to enable or disable providers, update API keys and choose a local speech policy. Enable MOSS-Nano and save to switch between browser speech and MOSS. Disabling MOSS keeps its server address and voice settings.' },
          { label: 'Voice volume slider', detail: 'Drag or use arrow keys to change voice volume. With sound effects enabled, releasing the pointer or finishing a keyboard adjustment previews the level using the current sound pack. Restore default returns this field to its base value. Click Save to keep the change.' },
          { label: 'Playback speed slider', detail: 'Drag or use the keyboard to set 0.5×–2.0× speed. Doubao applies speed during cloud synthesis and plays the result at 1×. Xiaomi PCM adjusts speed locally, which also changes pitch.' },
          { label: 'Models and voices', detail: 'Xiaomi offers presets and Voice Design. Doubao remembers separate voices for TTS 2.0, Clone 2.0 and TTS 3.0. Fish Audio defaults to s3-pro-free. Breeze offers Chinese and English, Multilingual, or TTS 2.6 (bidirectional streaming). Copy a selected cloud voice ID beside the search box.' },
          { label: 'Doubao 3.0', detail: 'Enable model access first. Pick a dedicated 3.0 voice, then choose Audio tags to insert [happy], [chuckles] or other cues from the 19 emotions and 17 vocal sounds.' },
          { label: 'Voice Design picker', detail: 'Open the picker and choose Custom or a preset. Custom enables the editable description. Edit the description directly and save the settings when it is ready.' },
          { label: 'Speech instructions and styles', detail: 'Xiaomi, Doubao Standard and Breeze offer separate style presets and custom instructions, saved independently. Xiaomi built-in voices add no style by default. A nonempty instruction takes priority over presetStylePrompt; an existing presetStylePrompt is used only when the instruction is blank. Voice Design keeps its voice description. Browser speech and Doubao cloning use their default delivery.' },
          { label: 'Providers', detail: 'Manage provider switches, keys and local speech strategy under Providers. Enable and save MOSS-Nano to switch between the browser and MOSS. Turning MOSS off preserves its URL and voice.' },
          { label: 'Voice selection', detail: 'Filter built-in voices by name or trait. Use arrow keys, Home and End to browse. Select the name to switch voices or use Play to hear a sample. The browser picker shows language and availability and is disabled when local speech is off.' },
          { label: 'Read-aloud range', detail: 'Excerpt reads the first segment and adds a closing cue when much of the text is skipped. Full reads the complete text. Concise selects key sentences from across the text. Web message playback, automatic playback, voice calls and dsh-Go use the same range. Archive replay uses the range from the saved recording. The selected range is explained below the cards. Save your selection in plugin settings. The Voice reading page saves it immediately.' },
          { label: 'Speech strategy radios', detail: 'Choose Cloud first, Local first, or Disable local. Cloud speech uses the selected provider. The first two choose the fallback order; disabling local speech uses only the cloud provider.' },
          { label: 'Restore default buttons', detail: 'Fields marked Overridden expose Restore default. Clicking it clears that field’s user override and returns to its base value; it does not bypass Save or affect other fields.' },
        ],
      },
      {
        id: 'manual-reading',
        title: 'Automatic reading and reply preferences',
        summary: 'The host chooses which replies to read; the plugin chooses how much of each reply to read.',
        items: [
          { label: 'Dedicated Voice reading page', detail: 'Voice reading in the sidebar opens the independent host settings page for autoplay, voices, and read scope. Use plugin settings for API keys, models, speech instructions, and integrations.' },
          { label: 'All replies / Final answer only', detail: 'All replies allows supported models to read during generation; other replies play after completion. Final answer only waits for the turn to finish, reads the final answer identified by the host, then applies the plugin read scope.' },
          { label: 'Stopping and switching', detail: 'Switching conversations, opening an existing conversation, or enabling autoplay does not replay old content. Changing the host reply preference stops current automatic reading and applies next turn. Manual reading still uses the selected message and read scope.' },
          { label: 'Avoiding duplicate playback', detail: 'Text already queued for live reading is not automatically replayed from the beginning after completion. Manual reading can replay it. A cloud failure after playback starts does not restart the reply with browser speech.' },
        ],
      },
      {
        id: 'manual-broadcast',
        title: '05 · Playback, calls and connections',
        summary: 'Choose what to read aloud, manage calls and connect other apps.',
        items: [
          { label: 'External providers', detail: 'Allow or disable external providers under Providers. Access is on by default. Turn it off and save to restore your built-in provider.' },
          { label: 'Call appearance', detail: 'Choose an avatar, model file, immersive view or companion mode. Preview changes without placing a call or accessing the microphone.' },
          { label: 'Random Live2D expressions', detail: 'On by default. During idle moments in a call or Companion mode, the avatar picks an expression from the model and waits 12–24 seconds between expressions. Even with this off, tap the avatar or focus it and press Enter or Space to cycle through expressions and gestures.' },
          { label: 'Voice input', detail: 'Speech and sound effects stop automatically during official DSH voice input. New audio can play once recording or transcription ends.' },
          { label: 'Host announcements', detail: 'Question titles are enabled by default and follow autoplay. Only the current title is read; changing, submitting, closing, or switching sessions cancels speech. Existing cards are not replayed on activation, and busy speech is respected. Approval reminders and Background job results are off by default, independent of autoplay, and limited to the current conversation. Answered or withdrawn approvals stop speech. Jobs announce settlement only after their live state was observed. The corresponding host services must be available.' },
          { label: 'dsh-meme', detail: 'Enable the QQ Bot component. Then open Meme settings under Connections → Plugin integrations to manage memes and packs.' },
          { label: 'Plugin integrations', detail: 'dsh-pet is off by default; the dsh-whale-musume speech API is on. Source names link to their projects. QQ Bot starts off: enable and save it for automatic full voice replies; leave it off for voice on request. Enable QQ Bot Megaphone and select its QQ preset using the dedicated setup guide.' },
          { label: 'Open API', detail: 'Manage access tokens and the AI Passport endpoint under Connections → Open API. Save the token before using it.' },
          { label: 'Devices and DSH', detail: 'Manage DSH speech services, QQ Bot and AI Passport under Connections. Configure QQ speech, voices, persona and memory separately. Save each memory entry individually. AI Passport includes pairing, conversations, speech and advanced controls.' },
          { label: 'Sidebar shortcut', detail: 'Switching Show in sidebar under Preferences → General & data also saves pending Voice Studio edits. Minimal mode applies immediately.' },
          { label: 'Preview text field', detail: 'Enter up to 100 characters and preview them right away. Your browser saves the text after a 0.6-second pause or when you leave the field. Clear it and reopen Voice Studio to restore the greeting. Model, voice, volume, and speed drafts apply immediately, but a new API key must be saved first.' },
          { label: 'Sample texts', detail: 'Pick a greeting, joke, news item, story, welcome or dialogue below the preview editor. Editing text or choosing a sample stops the current preview and clears the previous audio download.' },
          { label: 'Downloads and audio tags', detail: 'Download the generated MP3 or WAV directly. MOSS audio supports downloads. Browser speech does not. Supported models offer an audio tags menu. The resulting preview text can contain up to 100 characters.' },
          { label: 'Play and stop', detail: 'Use Play preview in Overview or the preview editor. Press it again to stop loading or playing. Status text identifies the source and reports key, quota, timeout, local voice or browser playback errors.' },
        ],
        links: [{ label: 'Set up QQ Bot', href: '#qqbot' }],
      },
      {
        id: 'manual-sounds',
        title: '06 · Appearance and sound effects',
        summary: 'Choose UI sounds for DSH tasks and clicks.',
        items: [
          { label: 'Sound scope', detail: 'In Preferences → Sound library, enable sounds and select all sounds, clicks only, or tasks only. Turning sounds off preserves the scope, volume and pack.' },
          { label: 'Sound volume', detail: 'Drag or use arrow keys to change the volume. A sound plays when you finish adjusting it.' },
          { label: 'Sound pack buttons', detail: 'Click a pack card to select it; clicking the current card again plays a click cue. Arrow keys, Home, and End move through all 12 packs. The selected card exposes its checked state.' },
          { label: 'Preview cues', detail: 'Play a start, completion, failure, reminder or click cue to hear the selected pack.' },
          { label: 'Appearance and captions', detail: 'Holo cards, voice avatars and the read-aloud waveform start on. You can turn each off in Preferences → Appearance & captions, or enable captions and the response orb. Reduced motion replaces some animations with still effects.' },
        ],
      },
      {
        id: 'manual-actions',
        title: '07 · Recording, playback and saving',
        summary: 'Continue recent work from Overview, or open Recording Studio and Audio Archive from the navigation.',
        items: [
          { label: 'Help & about', detail: 'Find release highlights, setup guides and source code. Manage local data under Preferences → General & data.' },
          { label: 'Recording Studio', detail: 'Search scripts by title, line or cast member. Paste or create a script, switch between cards and plain text and assign voices from the cast library. Track progress, listen and download in Tasks.' },
          { label: 'Audio Archive', detail: 'Scroll through recordings independently. Filtering by source, status or text returns the list to the top. Expand a recording for the transcript and playback controls. Pause, seek or download audio. Deletion requires confirmation. Clearing includes hidden results. The host retains up to 300 items or 512 MB. Browser storage holds up to 100 items or 100 MB. Leaving stops replay.' },
          { label: 'Discard changes', detail: 'Appears when settings have unsaved changes. Click to discard the draft and restore the last saved settings.' },
          { label: 'Save', detail: 'Save applies Voice Studio edits across pages. Resolve any reported conflicts or errors before trying again. Scripts, cast members and connectors have their own save actions.' },
        ],
      },
      {
        id: 'manual-troubleshooting',
        title: '08 · Troubleshooting',
        summary: 'Distinguish the demo, browser speech, and real cloud synthesis before checking the corresponding settings.',
        items: [
          { label: 'What this preview verifies', detail: 'Saving, component states, and cloud synthesis here are simulated with demo audio. They do not check real provider permissions or QQ connectivity. Verify real cloud and QQ delivery in DSH; local browser speech can check this device’s audio permissions.' },
          { label: 'Recognized key format but cloud synthesis fails', detail: 'Recognizing a key format does not verify access. In real DSH, save the key and choose Disable local before previewing so fallback cannot hide a cloud error. Doubao also requires the selected model, resource, and voice. Agent Plan uses its dedicated key; Coding Plan does not include speech models.' },
          { label: 'Browser autoplay', detail: 'Play audio manually, check permissions, volume and output, then ensure Automatic playback is saved. Check QQ voice delivery in QQ separately.' },
          { label: 'Doubao live reading fails', detail: 'The real DSH host must support WebSocket upgrade; reverse proxies must forward Upgrade. Final answer only waits for the turn to end. Stopping speech or switching conversations does not replay old content.' },
        ],
      },
      {
        id: 'manual-preview-tools',
        title: '09 · Navigation and preview controls',
        summary: 'These controls belong to the local preview, not the plugin settings.',
        items: [
          { label: 'Language', detail: 'The top-bar language menu switches between Chinese and English and keeps your settings.' },
          { label: 'Theme', detail: 'Use the sun or moon button in the top bar to switch themes without changing settings.' },
        ],
      },
    ],
    notes: [
      { title: 'Persistence boundary', body: 'This page is a preview. All changes, including clicking Save, apply only to local mock data and never affect your DSH settings.' },
      { title: 'Audio permissions', body: 'The browser may block autoplay or local speech. If that happens, click the play button directly and check browser and system audio permissions.' },
    ],
  },
}

const GUIDE_COPY: Record<ManualGuideId, Record<PreviewLocale, ManualCopy>> = {
  manual: MANUAL_COPY,
  xiaomi: XIAOMI_GUIDE,
  doubao: DOUBAO_GUIDE,
  fish: FISH_GUIDE,
  breeze: BREEZE_GUIDE,
  qqbot: QQBOT_GUIDE,
  passport: PASSPORT_GUIDE,
}

const GUIDE_TABS: ReadonlyArray<{ id: ManualGuideId; label: Record<PreviewLocale, string> }> = [
  { id: 'manual', label: { zh: '总览手册', en: 'User manual' } },
  { id: 'xiaomi', label: { zh: '小米 MiMo', en: 'Xiaomi MiMo' } },
  { id: 'doubao', label: { zh: '豆包语音', en: 'Doubao Voice' } },
  { id: 'fish', label: { zh: 'Fish Audio', en: 'Fish Audio' } },
  { id: 'breeze', label: { zh: 'Breeze', en: 'Breeze' } },
  { id: 'qqbot', label: { zh: 'QQBot', en: 'QQBot' } },
  { id: 'passport', label: { zh: 'AI Passport', en: 'AI Passport' } },
]

const GUIDE_NAV_LABEL: Record<PreviewLocale, string> = {
  zh: '手册与接入教程',
  en: 'Manual and setup guides',
}

export function UserManual({ locale, guide = 'manual' }: { locale: PreviewLocale; guide?: ManualGuideId }): ReactElement {
  const tabsRef = useRef<HTMLElement>(null)

  // Keep the active tab visible inside a horizontally scrollable strip without moving page scroll.
  useEffect(() => {
    const nav = tabsRef.current
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return
    const left = active.offsetLeft
    const right = left + active.offsetWidth
    if (left < nav.scrollLeft) nav.scrollLeft = left
    else if (right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = right - nav.clientWidth
  }, [guide])

  return <div className="preview-manual-shell">
    <nav className="preview-manual-tabs" ref={tabsRef} aria-label={GUIDE_NAV_LABEL[locale]}>
      {GUIDE_TABS.map(tab => (
        <a
          key={tab.id}
          href={`#${tab.id}`}
          className="preview-manual-tab"
          aria-current={guide === tab.id ? 'page' : undefined}
        >
          {tab.label[locale]}
        </a>
      ))}
    </nav>
    <DocumentPage key={guide} copy={GUIDE_COPY[guide][locale]} />
  </div>
}

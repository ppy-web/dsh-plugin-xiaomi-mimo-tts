import type { ManualCopy } from './document-page.js'
import type { PreviewLocale } from './preview-copy.js'

const REGISTER = 'https://fish.audio/?aff=EYEI4TKZPE26I'
const MODELS = 'https://docs.fish.audio/developer-guide/models-pricing/models-overview'
const EMOTIONS = 'https://docs.fish.audio/developer-guide/core-features/emotions'
const TRANSCRIBE = 'https://docs.fish.audio/developer-guide/models-pricing/models/transcribe-2'
const COKECLOUD = 'https://vip.ih004.com/#/register?code=UHKslrCy'

export const FISH_GUIDE: Record<PreviewLocale, ManualCopy> = {
  zh: {
    title: '用 Fish Audio 鱼声解锁海量社区声线',
    intro: 'Fish Audio（鱼声）提供云端语音合成、社区音色库、声音克隆与录音转写。本插件默认使用免费模型 s3-pro-free，并支持 S3 Pro、S2.1 Pro、Drama 3、24 kHz 流式播放和自定义 Reference ID。需要可访问海外服务的外网环境；请同时确认浏览器能打开官网、运行 DSH 的机器能连接 API。',
    toc: '本页目录',
    sections: [
      {
        id: 'fish-start', title: '先了解优点与限制',
        summary: '想要丰富多样的社区声线、免费体验模型或兼顾录音识别时，可以从 Fish Audio 开始。',
        items: [
          { label: '优点 · 免费体验与丰富声线', detail: '插件内置 35 款精选社区声线，默认使用 s3-pro-free 免费模型（受官方免费用量限制）；也可按需切换 s3-pro、s2.1-pro-free、s2.1-pro 或 drama-3。支持填任意官网音色或个人克隆音色的 Reference ID，留空则使用默认声线。' },
          { label: '优点 · 流式播放与情绪标签', detail: '支持 24 kHz 流式播放和 0.5×–2.0× 云端语速调节。S3 Pro 与 S2.1 Pro 支持英文方括号声音标签（如 [happy]、[sighing]），可直接通过试听区或录音棚的「声音标签」菜单插入。' },
          { label: '优点 · 共用密钥支持录音识别', detail: '同一把 API Key 还可驱动「语音识别服务」中的 Fish Audio 转写（transcribe-2-pro），供 DSH 语音输入或 AI Passport 使用；录音识别与语音合成单独计费。' },
          { label: '限制 · 外网环境与免费额度', detail: '需要可访问海外服务的网络环境，尤其是运行 DSH 的进程必须能连接 Fish Audio API。免费模型有官方用量与速率限制；Fish Audio 不使用单独的「语音指令」输入框，情绪通过正文中的英文方括号标签控制。' },
        ],
        links: [{ label: '去注册 Fish Audio', href: REGISTER }, { label: '官方模型与计费说明', href: MODELS }, { label: '官方情绪标签说明', href: EMOTIONS }],
      },
      {
        id: 'fish-network', title: '准备外网环境',
        summary: '网页由浏览器打开，语音合成与转写由 DSH 服务端发起；两边都要能访问对应服务。',
        items: [
          { label: '本机运行 DSH', detail: '先确认浏览器能打开 Fish Audio 官网和音色库，再确认运行 DSH 的进程也能访问海外 API。仅给浏览器配置代理不一定覆盖 Node.js 进程，请使用系统代理或能覆盖 DSH 进程的网络方案。' },
          { label: '远程或容器部署', detail: '如果在服务器或容器中运行 DSH，请在该环境内确认外网连通性、DNS 与代理配置；遇到超时优先排查服务端网络。' },
          { label: 'CokeCloud 网络服务', detail: '需要外网连接方案时，可通过下方 CokeCloud 链接了解和注册。网络服务与 Fish Audio 账户相互独立，互不影响额度。' },
        ],
        links: [{ label: 'CokeCloud · 注册与网络服务', href: COKECLOUD }],
      },
      {
        id: 'fish-register', title: '注册账号并创建 API Key',
        summary: '完成注册后在 Fish Audio 控制台生成 API Key，再填入 DSH 保存。',
        steps: [
          { title: '注册并登录 Fish Audio', detail: '点击「去注册 Fish Audio」完成账号注册和登录。可在官网音色库试听各种公开声线，或上传参考音频创建个人克隆音色。' },
          { title: '创建并复制 API Key', detail: '进入官网控制台的 API Keys 页面，创建并复制完整的 API Key。登录密码和音色 Reference ID 都不能代替 API Key；密钥仅填写到真实 DSH 的密码框，不要泄露给他人。' },
          { title: '了解模型与余额', detail: '插件默认选择 s3-pro-free，方便零成本上手体验；如免费额度用尽或需要更高稳定性和并发，请在官网查看余额并在插件中切换至 s3-pro 或其他付费模型。' },
        ],
        items: [],
        links: [{ label: '去注册 Fish Audio', href: REGISTER }, { label: '官方模型与计费说明', href: MODELS }],
      },
      {
        id: 'fish-configure', title: '在 DSH 配置并验证',
        summary: '本预览页使用模拟配置和演示音频，不会校验真实密钥或网络。请在真实 DSH 完成以下步骤。',
        steps: [
          { title: '确认启用 Fish Audio 并保存密钥', detail: '打开音色工坊「服务商」，Fish Audio 默认开启；点该行的「配置」，粘贴 API Key 后点击底部「保存」。新密钥必须先保存才能用于云端试听。' },
          { title: '选择模型与声线', detail: '进入「音色设置」，顶部切换为「Fish Audio 鱼声」。模型默认 s3-pro-free，可在内置声线列表中按名称或特征搜索，点右侧播放按钮直接试听；也可选择自定义，粘贴官网音色的 32 位 Reference ID（留空使用默认声线）。' },
          { title: '关闭本地兜底并试听验证', detail: '在「服务商」暂时将语音策略设为「关闭本地」并保存，再回到「音色设置」试听一句短文本。确认状态栏来源为 Fish Audio 且完整播放，再按需恢复本地兜底。' },
          { title: '插入声音标签与录音棚使用', detail: '在试听框或录音棚台词中点「声音标签」，可插入 [happy]、[sighing] 等英文标签。Fish Audio 音色同样可用于录音棚角色库和 QQ Bot 语音发送。' },
        ],
        items: [],
        links: [{ label: '浏览 Fish Audio 音色库', href: REGISTER }, { label: '官方情绪标签说明', href: EMOTIONS }, { label: '官方录音识别说明', href: TRANSCRIBE }],
      },
      {
        id: 'fish-troubleshooting', title: '常见问题',
        summary: '关闭本地兜底后，按网络 → 密钥 → 模型额度 → Reference ID 的顺序排查。',
        items: [
          { label: '网页能打开，但 DSH 试听超时或连接失败', detail: '检查 DSH 所在主机或容器到 Fish Audio API 的外网连接与代理配置；仅浏览器走代理无法覆盖 DSH 服务端请求。' },
          { label: '提示密钥被拒绝或限流', detail: '确认已在真实 DSH 保存完整且未吊销的 API Key。如果使用 s3-pro-free 触发免费额度或速率上限，可稍后重试，或充值后切换为 s3-pro 模型。' },
          { label: '自定义 Reference ID 无法合成', detail: '确认填写的是官网音色详情页中的 Reference ID，而不是音色显示名称或整段网址；私密克隆音色需确保归属于当前 API Key 所在账户。可先留空或换回内置声线排查。' },
          { label: '没有「语音指令」输入框？', detail: 'Fish Audio 通过正文里的英文方括号标签（如 [happy]、[whispering]）控制情绪与语气，不使用独立的语音指令字段。点击试听区或录音棚的「声音标签」即可快速插入。' },
        ],
        links: [{ label: 'QQBot 接入教程', href: '#qqbot' }, { label: '返回用户手册', href: '#manual' }],
      },
    ],
    notes: [{ title: '接入完成的标准', body: '在真实 DSH 关闭本地兜底后，Fish Audio 来源的短句可完整播放，API Key、模型与目标声线均已保存。之后再开启自动朗读、录音棚或 QQ 发送。' }],
  },
  en: {
    title: 'Unlock community voices with Fish Audio',
    intro: 'Fish Audio provides cloud speech synthesis, a large community voice library, voice cloning, and audio transcription. This plugin defaults to the free s3-pro-free model and supports S3 Pro, S2.1 Pro, Drama 3, 24 kHz streaming, and custom Reference IDs. Both your browser and the machine running DSH need access to overseas services.',
    toc: 'On this page',
    sections: [
      {
        id: 'fish-start', title: 'Strengths and limitations',
        summary: 'Start with Fish Audio when you want a huge library of community voices, a free trial model, or shared ASR.',
        items: [
          { label: 'Strength · Free model and wide voice library', detail: 'Includes 35 curated built-in community voices and defaults to s3-pro-free (subject to official free limits). Switch to s3-pro, s2.1-pro-free, s2.1-pro, or drama-3 anytime, enter any public or cloned Reference ID, or leave it blank for the default voice.' },
          { label: 'Strength · Streaming and emotion tags', detail: 'Supports 24 kHz streaming playback and 0.5×–2.0× cloud speed. S3 Pro and S2.1 Pro support inline English bracket tags such as [happy] and [sighing], available from the Audio tags menu.' },
          { label: 'Strength · Shared key for transcription', detail: 'The same API key also powers Fish Audio speech recognition (transcribe-2-pro) for DSH voice input and AI Passport. Transcription is billed separately from TTS.' },
          { label: 'Limit · Network access and free quota', detail: 'The DSH process needs access to Fish Audio APIs. Free models have usage and rate limits. Fish Audio controls delivery through inline bracket tags rather than a separate Speech instruction field.' },
        ],
        links: [{ label: 'Register for Fish Audio', href: REGISTER }, { label: 'Models and pricing', href: MODELS }, { label: 'Official emotion tags', href: EMOTIONS }],
      },
      {
        id: 'fish-network', title: 'Prepare network access',
        summary: 'Your browser opens the website while the DSH server sends synthesis requests; both need connectivity.',
        items: [
          { label: 'Local DSH', detail: 'Confirm the website opens in your browser and that the Node.js DSH process can reach Fish Audio APIs. A browser-only proxy may not cover server requests.' },
          { label: 'Remote or container deployment', detail: 'Verify outbound connectivity, DNS, and proxy settings on the server or inside the container if DSH runs remotely.' },
          { label: 'CokeCloud', detail: 'The link below opens an independent network service registration page. Its account and billing are separate from Fish Audio.' },
        ],
        links: [{ label: 'CokeCloud · Register for network access', href: COKECLOUD }],
      },
      {
        id: 'fish-register', title: 'Register and create an API key',
        summary: 'Sign up on Fish Audio, generate an API key in the console, and save it in DSH.',
        steps: [
          { title: 'Register and sign in', detail: 'Open Register for Fish Audio to create an account, explore the public voice library, or clone your own voice.' },
          { title: 'Create and copy an API key', detail: 'Open API Keys in the Fish Audio console and copy the full key. Do not enter a password or voice Reference ID in the key field, and keep the key private.' },
          { title: 'Check model limits and balance', detail: 's3-pro-free is selected by default so you can try it right away. For higher reliability or once free limits are reached, top up your balance and switch to s3-pro or another paid model.' },
        ],
        items: [],
        links: [{ label: 'Register for Fish Audio', href: REGISTER }, { label: 'Models and pricing', href: MODELS }],
      },
      {
        id: 'fish-configure', title: 'Configure and verify in DSH',
        summary: 'This preview uses mock settings and demo audio. Complete the steps below in real DSH.',
        steps: [
          { title: 'Save your API key', detail: 'Open Providers in Voice Studio (Fish Audio starts enabled), click Configure, paste your API key, and click Save. A new key must be saved before previewing.' },
          { title: 'Pick a model and voice', detail: 'Open Voice settings and switch the provider to Fish Audio. Keep s3-pro-free or select another model, search built-in voices, or choose Custom to enter a Reference ID (leave blank for the default voice).' },
          { title: 'Disable fallback and test', detail: 'Temporarily save Disable local under Providers, then play a short preview in Voice settings. Confirm Fish Audio is shown as the source and playback completes before restoring fallback.' },
          { title: 'Use audio tags and Recording Studio', detail: 'Use Audio tags to insert cues like [happy] or [sighing] in previews or Recording Studio scripts. Fish Audio voices also work in Recording Studio and QQ Bot.' },
        ],
        items: [],
        links: [{ label: 'Browse Fish Audio voices', href: REGISTER }, { label: 'Official emotion tags', href: EMOTIONS }, { label: 'Official transcription docs', href: TRANSCRIBE }],
      },
      {
        id: 'fish-troubleshooting', title: 'Troubleshooting',
        summary: 'Disable local fallback and check network → key → quota → Reference ID in order.',
        items: [
          { label: 'Website works but DSH times out', detail: 'Check network and proxy settings for the actual DSH process or server; browser-only proxies do not cover Node.js requests.' },
          { label: 'Key rejected or rate limited', detail: 'Verify the full active API key is saved in real DSH. If s3-pro-free hits free usage or rate limits, retry later or switch to s3-pro with account credit.' },
          { label: 'Custom Reference ID fails', detail: 'Paste only the Reference ID rather than a display name or full URL, and confirm private voices belong to the same account as your API key. Test with a built-in voice or blank ID first.' },
          { label: 'Why is there no Speech instruction box?', detail: 'Fish Audio uses inline English bracket tags (such as [happy] or [whispering]) inside the spoken text instead of a separate instruction box.' },
        ],
        links: [{ label: 'QQBot setup', href: '#qqbot' }, { label: 'User manual', href: '#manual' }],
      },
    ],
    notes: [{ title: 'A completed setup', body: 'With local fallback disabled in real DSH, a Fish Audio preview plays completely and your key, model, and voice are saved.' }],
  },
}

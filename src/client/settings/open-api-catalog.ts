import {
  CALL_API_ROUTE,
  TTS_CAPABILITIES_ROUTE,
  TTS_DOWNLOAD_ROUTE,
  TTS_EXPORT_ROUTE,
  TTS_OPEN_STUDIO_ROUTE,
  TTS_OPEN_SYNTHESIZE_ROUTE,
} from '../shared.js'
import { DEFAULT_PASSPORT_SETTINGS, type PassportConnectionStatus } from '../../types/passport.js'
import type { LocaleKey } from '../localization.js'

export type OpenApiLocale = 'zh' | 'en'
export type OpenApiCapabilityId = 'capabilities' | 'open-synthesize' | 'export-audio' | 'open-studio' | 'calls'
export type OpenApiScope = 'all' | OpenApiCapabilityId

export interface OpenApiRouteSpec {
  method: string
  pathSuffix: string
  auth: 'bearer' | 'signed-url'
}

export interface OpenApiCapabilityItem {
  id: OpenApiCapabilityId
  titleKey: LocaleKey
  badgeKey: LocaleKey
  summaryKey: LocaleKey
  hintKey: LocaleKey
  routes: readonly OpenApiRouteSpec[]
  highlights?: readonly string[]
}

export interface OpenApiCopyContext {
  baseUrl: string
  token?: string
  locale: OpenApiLocale
  callsEnabled?: boolean
  passport?: {
    url: string
    listening: boolean
    lanAddress?: string
    token?: string
  }
}

const stripRoutePrefix = (route: string): string => {
  const baseRoute = TTS_CAPABILITIES_ROUTE.replace(/\/capabilities$/u, '')
  return route.startsWith(baseRoute) ? route.slice(baseRoute.length) : route
}

const CAPABILITIES_SUFFIX = stripRoutePrefix(TTS_CAPABILITIES_ROUTE)
const OPEN_SYNTHESIZE_SUFFIX = stripRoutePrefix(TTS_OPEN_SYNTHESIZE_ROUTE)
const EXPORT_SUFFIX = stripRoutePrefix(TTS_EXPORT_ROUTE)
const DOWNLOAD_SUFFIX = stripRoutePrefix(TTS_DOWNLOAD_ROUTE)
const OPEN_STUDIO_SUFFIX = stripRoutePrefix(TTS_OPEN_STUDIO_ROUTE)
const CALLS_SUFFIX = stripRoutePrefix(CALL_API_ROUTE)

export const OPEN_API_CAPABILITIES: readonly OpenApiCapabilityItem[] = [
  {
    id: 'capabilities',
    titleKey: 'settings.openApiCapCapabilitiesTitle',
    badgeKey: 'settings.openApiCapCapabilitiesBadge',
    summaryKey: 'settings.openApiCapCapabilitiesSummary',
    hintKey: 'settings.openApiCapCapabilitiesHint',
    routes: [
      { method: 'GET', pathSuffix: CAPABILITIES_SUFFIX, auth: 'bearer' },
    ],
    highlights: ['providers', 'models', 'voices', 'formats', 'http.downloadTtlMs'],
  },
  {
    id: 'open-synthesize',
    titleKey: 'settings.openApiCapSynthesizeTitle',
    badgeKey: 'settings.openApiCapSynthesizeBadge',
    summaryKey: 'settings.openApiCapSynthesizeSummary',
    hintKey: 'settings.openApiCapSynthesizeHint',
    routes: [
      { method: 'POST', pathSuffix: OPEN_SYNTHESIZE_SUFFIX, auth: 'bearer' },
    ],
    highlights: ['text', 'format', 'provider', 'model', 'voice', 'speechInstruction', 'voiceDesignPrompt', 'voiceRate'],
  },
  {
    id: 'export-audio',
    titleKey: 'settings.openApiCapExportTitle',
    badgeKey: 'settings.openApiCapExportBadge',
    summaryKey: 'settings.openApiCapExportSummary',
    hintKey: 'settings.openApiCapExportHint',
    routes: [
      { method: 'POST', pathSuffix: EXPORT_SUFFIX, auth: 'bearer' },
      { method: 'GET/HEAD', pathSuffix: `${DOWNLOAD_SUFFIX}/<audioId>`, auth: 'signed-url' },
    ],
    highlights: ['text', 'format', 'provider', 'model', 'voice', 'speechInstruction', 'voiceDesignPrompt', 'voiceRate', 'maxDurationMs'],
  },
  {
    id: 'open-studio',
    titleKey: 'settings.openApiCapStudioTitle',
    badgeKey: 'settings.openApiCapStudioBadge',
    summaryKey: 'settings.openApiCapStudioSummary',
    hintKey: 'settings.openApiCapStudioHint',
    routes: [
      { method: 'GET', pathSuffix: OPEN_STUDIO_SUFFIX, auth: 'bearer' },
      { method: 'POST', pathSuffix: OPEN_STUDIO_SUFFIX, auth: 'bearer' },
    ],
    highlights: ['save-role', 'delete-role', 'import-script', 'save-script', 'delete-script', 'start-task', 'pause-task', 'resume-task', 'cancel-task', 'delete-task', 'export-task-audio'],
  },
  {
    id: 'calls',
    titleKey: 'settings.openApiCapCallsTitle',
    badgeKey: 'settings.openApiCapCallsBadge',
    summaryKey: 'settings.openApiCapCallsSummary',
    hintKey: 'settings.openApiCapCallsHint',
    routes: [
      { method: 'POST', pathSuffix: CALLS_SUFFIX, auth: 'bearer' },
      { method: 'GET/DELETE', pathSuffix: `${CALLS_SUFFIX}/<callId>`, auth: 'bearer' },
    ],
    highlights: ['sessionId', 'reason', 'opening', 'mode', 'timeout', 'requestId'],
  },
]

const normalizeBaseUrl = (baseUrl: string): string => baseUrl.trim().replace(/\/+$/u, '')
const normalizeOpenApiToken = (token?: string): string => token?.trim() || '<openApiToken>'
const normalizePassportToken = (token?: string): string => token?.trim() || '<Terminal Connector accessToken>'

export function resolvePassportHealthUrl(status?: Pick<PassportConnectionStatus, 'host' | 'port'> | null): string {
  const rawHost = status?.host?.trim() || ''
  const host = !rawHost || rawHost === '0.0.0.0' || rawHost === '::' ? '127.0.0.1' : rawHost
  const port = status?.port ?? DEFAULT_PASSPORT_SETTINGS.port
  const bracketedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  return `http://${bracketedHost}:${port}/api/health`
}

function passportHealthFromSynthesizeUrl(url: string): string {
  return url.replace(/\/+$/u, '').replace(/\/api\/synthesize$/iu, '/api/health')
}

export function buildCapabilityCurl(
  id: OpenApiCapabilityId,
  context: Pick<OpenApiCopyContext, 'baseUrl' | 'token' | 'locale'>,
): string {
  const base = normalizeBaseUrl(context.baseUrl)
  const token = normalizeOpenApiToken(context.token)
  const isZh = context.locale === 'zh'

  switch (id) {
    case 'capabilities':
      return `curl -H "Authorization: Bearer ${token}" "${base}${CAPABILITIES_SUFFIX}"`
    case 'open-synthesize': {
      const sample = isZh ? '欢迎回来。' : 'Welcome back.'
      return `curl -X POST "${base}${OPEN_SYNTHESIZE_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"text":"${sample}","format":"wav"}' --output speech.wav`
    }
    case 'export-audio': {
      const sample = isZh ? '欢迎回来。' : 'Welcome back.'
      const comment = isZh
        ? '# 使用响应中的 url（相对于导出接口 URL 解析），无需 Bearer 请求头：'
        : '# Download using the returned url (resolved against the export endpoint), no Bearer header required:'
      return [
        `curl -X POST "${base}${EXPORT_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"text":"${sample}","format":"wav"}'`,
        comment,
        `curl "${base}${DOWNLOAD_SUFFIX}/<audioId>" --output speech.wav`,
      ].join('\n')
    }
    case 'open-studio': {
      if (isZh) {
        return [
          `# 1. 查询当前角色、剧本与任务`,
          `curl -H "Authorization: Bearer ${token}" "${base}${OPEN_STUDIO_SUFFIX}"`,
          `# 2. 保存角色（provider/model/voice 请先从 ${CAPABILITIES_SUFFIX} 获取）`,
          `curl -X POST "${base}${OPEN_STUDIO_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"action":"save-role","name":"旁白","provider":"xiaomi","model":"mimo-v2.5-tts","voice":"茉莉","speechInstruction":"沉稳自然"}'`,
          `# 3. 导入多角色剧本（格式：角色（情绪）[停顿 0.6s]：台词）`,
          `curl -X POST "${base}${OPEN_STUDIO_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"action":"import-script","title":"示例多音色剧场","text":"旁白（低沉）[停顿 0.6s]：夜深了。\\n小红（开心）：我们开始吧！"}'`,
          `# 4. 启动后台多音色合成任务（返回 201 { task }）`,
          `curl -X POST "${base}${OPEN_STUDIO_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"action":"start-task","scriptId":"<scriptId>"}'`,
          `# 5. 轮询任务进度直到 status === "completed"`,
          `curl -H "Authorization: Bearer ${token}" "${base}${OPEN_STUDIO_SUFFIX}?taskId=<taskId>"`,
          `# 6. 导出整集拼接 WAV 下载链接（返回 201），再用 GET 下载（无需 Bearer）`,
          `curl -X POST "${base}${OPEN_STUDIO_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"action":"export-task-audio","taskId":"<taskId>"}'`,
        ].join('\n')
      }
      return [
        `# 1. Inspect existing roles, scripts and tasks`,
        `curl -H "Authorization: Bearer ${token}" "${base}${OPEN_STUDIO_SUFFIX}"`,
        `# 2. Save a role (read valid provider/model/voice from ${CAPABILITIES_SUFFIX} first)`,
        `curl -X POST "${base}${OPEN_STUDIO_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"action":"save-role","name":"Narrator","provider":"xiaomi","model":"mimo-v2.5-tts","voice":"Chloe","speechInstruction":"Calm and steady"}'`,
        `# 3. Import a multi-role script (format: Role (emotion) [pause 0.6s]: dialogue)`,
        `curl -X POST "${base}${OPEN_STUDIO_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"action":"import-script","title":"Sample Multi-Voice Drama","text":"Narrator (calm) [pause 0.6s]: Night falls.\\nHost (excited): Let us begin!"}'`,
        `# 4. Start background multi-voice synthesis (returns 201 { task })`,
        `curl -X POST "${base}${OPEN_STUDIO_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"action":"start-task","scriptId":"<scriptId>"}'`,
        `# 5. Poll task status until status === "completed"`,
        `curl -H "Authorization: Bearer ${token}" "${base}${OPEN_STUDIO_SUFFIX}?taskId=<taskId>"`,
        `# 6. Export stitched WAV download URL (returns 201), then GET without Bearer`,
        `curl -X POST "${base}${OPEN_STUDIO_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"action":"export-task-audio","taskId":"<taskId>"}'`,
      ].join('\n')
    }
    case 'calls': {
      const reason = isZh ? '项目构建完成' : 'Build completed'
      const opening = isZh ? '构建通过了，要听一下结果吗？' : 'The build passed. Want to hear the summary?'
      const comment = isZh
        ? '# 查询状态或撤销未接听的来电：'
        : '# Poll status or cancel a pending call:'
      return [
        `curl -X POST "${base}${CALLS_SUFFIX}" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"sessionId":"<sessionId>","reason":"${reason}","opening":"${opening}","mode":"ring","timeout":30}'`,
        comment,
        `curl -H "Authorization: Bearer ${token}" "${base}${CALLS_SUFFIX}/<callId>"`,
        `curl -X DELETE -H "Authorization: Bearer ${token}" "${base}${CALLS_SUFFIX}/<callId>"`,
      ].join('\n')
    }
  }
}

function buildCapabilityDocSection(item: OpenApiCapabilityItem, context: OpenApiCopyContext): string {
  const base = normalizeBaseUrl(context.baseUrl)
  const isZh = context.locale === 'zh'
  const curl = buildCapabilityCurl(item.id, context)

  if (item.id === 'capabilities') {
    if (isZh) {
      return [
        `### 1. 能力与音色查询（\`GET ${CAPABILITIES_SUFFIX}\`）`,
        `- 地址：\`${base}${CAPABILITIES_SUFFIX}\``,
        `- 鉴权：\`Authorization: Bearer <openApiToken>\``,
        `- 用途：只读查询已开启且配置好 API Key（或外部已就绪）的服务商、各服务商当前选中模型的音色列表、支持格式与下载有效期（不消耗合成额度，不返回密钥，也不重复列出未选中模型）。`,
        `- 响应：\`200 OK\` JSON，包含 \`provider\`、\`formats\`、\`providers[].{id,configured,ready,selectedModel,selectedVoice,maxTextLength,models[]}\` 及 \`http.{formats,exportFormats,downloadTtlMs}\`。`,
        '```bash',
        curl,
        '```',
      ].join('\n')
    }
    return [
      `### 1. Capabilities & Voices (\`GET ${CAPABILITIES_SUFFIX}\`)`,
      `- URL: \`${base}${CAPABILITIES_SUFFIX}\``,
      `- Auth: \`Authorization: Bearer <openApiToken>\``,
      `- Purpose: Read-only lookup of enabled, API-key-configured (or ready external) providers, each provider’s currently selected model and voice catalog, supported formats, and download TTL (no quota consumed, no secrets returned, no unselected models duplicated).`,
      `- Response: \`200 OK\` JSON with \`provider\`, \`formats\`, \`providers[].{id,configured,ready,selectedModel,selectedVoice,maxTextLength,models[]}\`, and \`http.{formats,exportFormats,downloadTtlMs}\`.`,
      '```bash',
      curl,
      '```',
    ].join('\n')
  }

  if (item.id === 'open-synthesize') {
    if (isZh) {
      return [
        `### 2. 单句语音直出（\`POST ${OPEN_SYNTHESIZE_SUFFIX}\`）`,
        `- 地址：\`${base}${OPEN_SYNTHESIZE_SUFFIX}\``,
        `- 鉴权：\`Authorization: Bearer <openApiToken>\``,
        `- 请求头：\`Content-Type: application/json\``,
        `- 允许字段（出现未知字段返回 \`400 unknown-request-field\`）：\`text\`（必填）、\`format\`（\`mp3\` | \`wav\` | \`silk\`）、\`provider\`、\`engineRevision\`、\`model\`、\`voice\`、\`voiceDesignPrompt\`、\`speechInstruction\`、\`voiceRate\`（0.5–2）、\`maxDurationMs\`。`,
        `- 请求体上限：128 KiB。`,
        `- 响应：\`200 OK\` 直接返回原始音频二进制及对应 \`Content-Type\`，不写临时文件、不占下载名额。`,
        '```bash',
        curl,
        '```',
      ].join('\n')
    }
    return [
      `### 2. Direct Speech Synthesis (\`POST ${OPEN_SYNTHESIZE_SUFFIX}\`)`,
      `- URL: \`${base}${OPEN_SYNTHESIZE_SUFFIX}\``,
      `- Auth: \`Authorization: Bearer <openApiToken>\``,
      `- Header: \`Content-Type: application/json\``,
      `- Allowed fields (unknown fields return \`400 unknown-request-field\`): \`text\` (required), \`format\` (\`mp3\` | \`wav\` | \`silk\`), \`provider\`, \`engineRevision\`, \`model\`, \`voice\`, \`voiceDesignPrompt\`, \`speechInstruction\`, \`voiceRate\` (0.5–2), \`maxDurationMs\`.`,
      `- Body limit: 128 KiB.`,
      `- Response: \`200 OK\` raw audio bytes with matching \`Content-Type\`. Writes no temp file and consumes no download slot.`,
      '```bash',
      curl,
      '```',
    ].join('\n')
  }

  if (item.id === 'export-audio') {
    if (isZh) {
      return [
        `### 3. 音频导出与限时下载（\`POST ${EXPORT_SUFFIX}\` + \`GET/HEAD ${DOWNLOAD_SUFFIX}/<audioId>\`）`,
        `- 导出地址：\`${base}${EXPORT_SUFFIX}\`（需 \`Authorization: Bearer <openApiToken>\`）`,
        `- 下载地址：\`${base}${DOWNLOAD_SUFFIX}/<audioId>\`（支持 \`GET\` / \`HEAD\`，**无需 Bearer 令牌**，URL 自带随机访问凭据）`,
        `- 允许字段（未知字段返回 \`400 unknown-request-field\`）：同 \`${OPEN_SYNTHESIZE_SUFFIX}\`（\`text\`、\`provider\`、\`engineRevision\`、\`model\`、\`voice\`、\`voiceDesignPrompt\`、\`speechInstruction\`、\`voiceRate\`、\`format\`、\`maxDurationMs\`）。`,
        `- 响应：导出返回 \`201 Created\` JSON \`{ audioId, url, expiresAt, size, format, contentType, durationMs? }\`；请使用 \`new URL(result.url, response.url)\` 解析最终下载链接。`,
        `- 限制：下载链接最长有效 24 小时，同时最多保留 256 个有效下载。`,
        '```bash',
        curl,
        '```',
      ].join('\n')
    }
    return [
      `### 3. Export & Timed Download (\`POST ${EXPORT_SUFFIX}\` + \`GET/HEAD ${DOWNLOAD_SUFFIX}/<audioId>\`)`,
      `- Export URL: \`${base}${EXPORT_SUFFIX}\` (requires \`Authorization: Bearer <openApiToken>\`)`,
      `- Download URL: \`${base}${DOWNLOAD_SUFFIX}/<audioId>\` (\`GET\` / \`HEAD\`, **no Bearer token required**; URL carries a random credential)`,
      `- Allowed fields (unknown fields return \`400 unknown-request-field\`): same as \`${OPEN_SYNTHESIZE_SUFFIX}\` (\`text\`, \`provider\`, \`engineRevision\`, \`model\`, \`voice\`, \`voiceDesignPrompt\`, \`speechInstruction\`, \`voiceRate\`, \`format\`, \`maxDurationMs\`).`,
      `- Response: \`201 Created\` JSON \`{ audioId, url, expiresAt, size, format, contentType, durationMs? }\`. Resolve \`new URL(result.url, response.url)\` for the final download link.`,
      `- Limits: URLs expire after up to 24 hours; up to 256 active downloads per host.`,
      '```bash',
      curl,
      '```',
    ].join('\n')
  }

  if (item.id === 'open-studio') {
    if (isZh) {
      return [
        `### 4. 多音色合成 / 录音棚（\`GET/POST ${OPEN_STUDIO_SUFFIX}\`）`,
        `- 地址：\`${base}${OPEN_STUDIO_SUFFIX}\``,
        `- 鉴权：\`Authorization: Bearer <openApiToken>\``,
        `- 用途：编排多角色音色、导入或保存多角色剧本、发起后台多音色合成任务、查询进度并导出整集拼接 WAV 下载链接。`,
        `- 查询（\`GET\`）：`,
        `  - \`${OPEN_STUDIO_SUFFIX}\`：读取完整快照（\`roles\`、\`scripts\`、\`tasks\`）`,
        `  - \`${OPEN_STUDIO_SUFFIX}?taskId=<id>\`：查询单个录制任务状态与逐句进度`,
        `  - \`${OPEN_STUDIO_SUFFIX}?requestId=<id>\`：查询导演请求回执（不能与 \`taskId\` 同传）`,
        `- 操作（\`POST\` JSON，\`action\` 必填，未知字段返回 \`400 unknown-request-field\`）：`,
        `  - 角色管理：\`save-role\`（\`id?\`, \`name\`, \`color?\`, \`provider\`, \`configurationId?\`, \`model?\`, \`voice?\`, \`voiceDesignPrompt?\`, \`speechInstruction?\`, \`voiceRate?\`）、\`delete-role\`（\`roleId\`）`,
        `  - 剧本管理：\`import-script\`（\`id?\`, \`title\`, \`description?\`, \`text\` 纯文本格式 \`角色（情绪）[停顿 0.8s]：台词\`, \`defaultNarratorName?\`）、\`save-script\`（\`id?\`, \`title\`, \`description?\`, \`lines[]\`）、\`delete-script\`（\`scriptId\`）`,
        `  - 任务控制：\`start-task\`（\`scriptId?\` 或 \`title\` + \`lines[]\`, \`autoStart?\`，返回 \`201 { task }\`）、\`pause-task\`、\`resume-task\`、\`cancel-task\`、\`delete-task\`（均传 \`taskId\`）`,
        `  - 导出音频：\`export-task-audio\`（传 \`taskId\`，返回 \`201\` 限时下载 URL，再 \`GET ${DOWNLOAD_SUFFIX}/<audioId>\` 下载拼接 WAV）`,
        `- 限制：请求体上限 2 MiB；单剧最多 300 句，单句最多 500 字。`,
        '```bash',
        curl,
        '```',
      ].join('\n')
    }
    return [
      `### 4. Multi-voice Synthesis / Recording Studio (\`GET/POST ${OPEN_STUDIO_SUFFIX}\`)`,
      `- URL: \`${base}${OPEN_STUDIO_SUFFIX}\``,
      `- Auth: \`Authorization: Bearer <openApiToken>\``,
      `- Purpose: Manage character voices, import or save multi-role scripts, run background multi-voice synthesis jobs, poll progress, and export stitched WAV download links.`,
      `- Queries (\`GET\`):`,
      `  - \`${OPEN_STUDIO_SUFFIX}\`: full snapshot (\`roles\`, \`scripts\`, \`tasks\`)`,
      `  - \`${OPEN_STUDIO_SUFFIX}?taskId=<id>\`: single task status and per-line progress`,
      `  - \`${OPEN_STUDIO_SUFFIX}?requestId=<id>\`: director request receipt (mutually exclusive with \`taskId\`)`,
      `- Actions (\`POST\` JSON, \`action\` required, unknown fields return \`400 unknown-request-field\`):`,
      `  - Roles: \`save-role\` (\`id?\`, \`name\`, \`color?\`, \`provider\`, \`configurationId?\`, \`model?\`, \`voice?\`, \`voiceDesignPrompt?\`, \`speechInstruction?\`, \`voiceRate?\`), \`delete-role\` (\`roleId\`)`,
      `  - Scripts: \`import-script\` (\`id?\`, \`title\`, \`description?\`, \`text\` plain text \`Role (emotion) [pause 0.8s]: dialogue\`, \`defaultNarratorName?\`), \`save-script\` (\`id?\`, \`title\`, \`description?\`, \`lines[]\`), \`delete-script\` (\`scriptId\`)`,
      `  - Tasks: \`start-task\` (\`scriptId?\` or \`title\` + \`lines[]\`, \`autoStart?\`, returns \`201 { task }\`), \`pause-task\`, \`resume-task\`, \`cancel-task\`, \`delete-task\` (all take \`taskId\`)`,
      `  - Export: \`export-task-audio\` (\`taskId\`, returns \`201\` timed download URL; fetch stitched WAV with \`GET ${DOWNLOAD_SUFFIX}/<audioId>\`)`,
      `- Limits: 2 MiB JSON body limit; max 300 lines per script, max 500 characters per line.`,
      '```bash',
      curl,
      '```',
    ].join('\n')
  }

  const callsStatusText = context.callsEnabled === undefined
    ? ''
    : context.callsEnabled
      ? (isZh ? '（当前状态：已授权）' : ' (Status: authorized)')
      : (isZh ? '（当前状态：需在「实时通话」开启总开关与「允许外部 API 来电」）' : ' (Status: enable Voice Call and Allow external API calls first)')

  if (isZh) {
    return [
      `### 5. 外部主动来电与通知（\`POST ${CALLS_SUFFIX}\` + \`GET/DELETE ${CALLS_SUFFIX}/<callId>\`）${callsStatusText}`,
      `- 地址：\`${base}${CALLS_SUFFIX}\``,
      `- 鉴权：\`Authorization: Bearer <openApiToken>\``,
      `- 前提：需在「实时通话」同时开启总开关与「允许外部 API 来电」，并保存有效令牌。`,
      `- 允许字段（未知字段返回 \`400 unknown-request-field\`）：\`sessionId\`（必填，主会话 ID，≤256 字）、\`reason\`（必填，≤120 字）、\`opening\`（可选，≤500 字）、\`mode\`（\`ring\` 双向通话 | \`notify\` 单句通知）、\`timeout\`（5–60 秒，默认 30）、\`requestId\`（可选幂等去重，≤128 字）。`,
      `- 响应：创建返回 \`202 Accepted\` JSON \`{ callId, status, expiresAt }\`；查询与撤销返回 \`200 OK\` 同结构回执。`,
      `- 状态：\`queued\`、\`ringing\`、\`notifying\`、\`connecting\`、\`connected\`、\`ended\`、\`declined\`、\`missed\`、\`cancelled\`、\`failed\`、\`expired\`、\`suppressed\`、\`offline\`。`,
      '```bash',
      curl,
      '```',
    ].join('\n')
  }
  return [
    `### 5. External Calls & Notifications (\`POST ${CALLS_SUFFIX}\` + \`GET/DELETE ${CALLS_SUFFIX}/<callId>\`)${callsStatusText}`,
    `- URL: \`${base}${CALLS_SUFFIX}\``,
    `- Auth: \`Authorization: Bearer <openApiToken>\``,
    `- Prerequisite: enable both Voice Call and Allow external API calls, with a saved Open API token.`,
    `- Allowed fields (unknown fields return \`400 unknown-request-field\`): \`sessionId\` (required, main session ID, ≤256 chars), \`reason\` (required, ≤120 chars), \`opening\` (optional, ≤500 chars), \`mode\` (\`ring\` two-way call | \`notify\` one-line alert), \`timeout\` (5–60s, default 30), \`requestId\` (optional idempotency key, ≤128 chars).`,
    `- Response: \`202 Accepted\` JSON \`{ callId, status, expiresAt }\` on create; \`200 OK\` with same shape on \`GET\` / \`DELETE\`.`,
    `- States: \`queued\`, \`ringing\`, \`notifying\`, \`connecting\`, \`connected\`, \`ended\`, \`declined\`, \`missed\`, \`cancelled\`, \`failed\`, \`expired\`, \`suppressed\`, \`offline\`.`,
    '```bash',
    curl,
    '```',
  ].join('\n')
}

export function buildOpenApiDocs(context: OpenApiCopyContext, scope: OpenApiScope = 'all'): string {
  const base = normalizeBaseUrl(context.baseUrl)
  const token = normalizeOpenApiToken(context.token)
  const isZh = context.locale === 'zh'
  const selected = scope === 'all'
    ? OPEN_API_CAPABILITIES
    : OPEN_API_CAPABILITIES.filter(item => item.id === scope)

  const header = isZh
    ? [
      `# DSH 音色工坊 · 开放接口文档`,
      ``,
      `- Base URL：\`${base}\``,
      `- 鉴权请求头：\`Authorization: Bearer ${token}\``,
      `- JSON 请求头：\`Content-Type: application/json\``,
      `- 跨域说明：拒绝来自其他 Origin 的浏览器跨域请求，不提供 CORS；请从服务端、CLI、脚本或 HTTP 客户端直接调用。`,
    ]
    : [
      `# DSH Voice Studio · Open API Reference`,
      ``,
      `- Base URL: \`${base}\``,
      `- Auth header: \`Authorization: Bearer ${token}\``,
      `- JSON header: \`Content-Type: application/json\``,
      `- CORS note: cross-origin browser requests are rejected (no CORS). Call directly from backends, CLIs, scripts, or HTTP clients.`,
    ]

  const parts: string[] = [header.join('\n')]

  if (scope === 'all') {
    const tableLines = isZh
      ? [
        `## 能力总览`,
        ``,
        `| 能力 | 方法与路径 | 说明 |`,
        `| --- | --- | --- |`,
        `| 能力与音色查询 | \`GET ${CAPABILITIES_SUFFIX}\` | 查询服务商、模型、音色和格式 |`,
        `| 单句语音直出 | \`POST ${OPEN_SYNTHESIZE_SUFFIX}\` | 直接返回 HTTP 200 音频二进制 |`,
        `| 音频导出与下载 | \`POST ${EXPORT_SUFFIX}\` / \`GET ${DOWNLOAD_SUFFIX}/<audioId>\` | 生成 24h 限时下载链接 |`,
        `| 多音色合成（录音棚） | \`GET/POST ${OPEN_STUDIO_SUFFIX}\` | 多角色音色、剧本编排与后台拼接合成 |`,
        `| 外部主动来电与通知 | \`POST ${CALLS_SUFFIX}\` / \`GET,DELETE ${CALLS_SUFFIX}/<callId>\` | 向指定主会话发起通话或通知 |`,
      ]
      : [
        `## Overview`,
        ``,
        `| Capability | Method & Path | Description |`,
        `| --- | --- | --- |`,
        `| Capabilities & Voices | \`GET ${CAPABILITIES_SUFFIX}\` | Read providers, models, voices, and formats |`,
        `| Direct Speech Synthesis | \`POST ${OPEN_SYNTHESIZE_SUFFIX}\` | Return HTTP 200 raw audio bytes |`,
        `| Export & Download | \`POST ${EXPORT_SUFFIX}\` / \`GET ${DOWNLOAD_SUFFIX}/<audioId>\` | Create 24h timed download URLs |`,
        `| Multi-voice Synthesis (Studio) | \`GET/POST ${OPEN_STUDIO_SUFFIX}\` | Manage cast, scripts, and background synthesis |`,
        `| External Calls & Alerts | \`POST ${CALLS_SUFFIX}\` / \`GET,DELETE ${CALLS_SUFFIX}/<callId>\` | Initiate calls or alerts in a main session |`,
      ]
    if (context.passport) {
      const passportUrl = context.passport.url.replace(/\/+$/u, '')
      const passportHealth = passportHealthFromSynthesizeUrl(passportUrl)
      tableLines.push(
        isZh
          ? `| 终端连接器独立直出 | \`POST ${passportUrl}\` / \`GET ${passportHealth}\` | 独立端口直出音频，使用终端连接器的 accessToken |`
          : `| Terminal Connector Direct Port | \`POST ${passportUrl}\` / \`GET ${passportHealth}\` | Standalone direct audio port using Terminal Connector accessToken |`,
      )
    }
    parts.push(tableLines.join('\n'))
  }

  parts.push(
    (isZh ? '## 接口详情\n\n' : '## Endpoint Details\n\n')
    + selected.map(item => buildCapabilityDocSection(item, context)).join('\n\n'),
  )

  if (scope === 'all' && context.passport) {
    const passportUrl = context.passport.url.replace(/\/+$/u, '')
    const passportHealth = passportHealthFromSynthesizeUrl(passportUrl)
    const pToken = normalizePassportToken(context.passport.token)
    const stateLabel = isZh
      ? (context.passport.listening ? '监听中' : '未监听')
      : (context.passport.listening ? 'Listening' : 'Stopped')
    const lanLine = context.passport.lanAddress?.trim()
      ? (isZh
        ? `- 局域网参考：\`http://${context.passport.lanAddress.trim()}:${passportUrl.match(/^https?:\/\/[^/:]+:(\d+)/iu)?.[1] ?? DEFAULT_PASSPORT_SETTINGS.port}/api/synthesize\``
        : `- LAN reference: \`http://${context.passport.lanAddress.trim()}:${passportUrl.match(/^https?:\/\/[^/:]+:(\d+)/iu)?.[1] ?? DEFAULT_PASSPORT_SETTINGS.port}/api/synthesize\``)
      : ''
    parts.push(
      (isZh
        ? [
          `## 附：终端连接器独立直出端口（${stateLabel}）`,
          `- 直出地址：\`POST ${passportUrl}\``,
          `- 健康检查：\`GET ${passportHealth}\``,
          `- 鉴权：\`Authorization: Bearer ${pToken}\`（使用终端连接器的 \`accessToken\`，不经过 DSH 网页会话门禁）`,
          ...(lanLine ? [lanLine] : []),
        ]
        : [
          `## Appendix: Terminal Connector Standalone Port (${stateLabel})`,
          `- Direct synthesis: \`POST ${passportUrl}\``,
          `- Health check: \`GET ${passportHealth}\``,
          `- Auth: \`Authorization: Bearer ${pToken}\` (uses Terminal Connector \`accessToken\`; bypasses DSH web session guard)`,
          ...(lanLine ? [lanLine] : []),
        ]
      ).join('\n'),
    )
  }

  parts.push(
    isZh
      ? [
        `## 常见错误码`,
        `- \`400\`：\`invalid-request\` / \`unknown-request-field\` / \`invalid-audio-format\` / \`text-required\``,
        `- \`401\`：\`open-api-unauthorized\`（缺少或错误的 Bearer 令牌）`,
        `- \`403\`：\`cross-origin-denied\`（跨域浏览器请求）/ \`calls-disabled\``,
        `- \`404\`：\`audio-not-found\` / \`studio-task-not-found\` / \`invalid-session\``,
        `- \`409\`：\`api-key-not-configured\` / \`speech-engine-changed\``,
        `- \`413\`：\`request-body-too-large\` / \`text-too-long\` / \`speech-too-long\``,
        `- \`415\`：\`json-required\`（缺少 \`Content-Type: application/json\`）`,
        `- \`503\`：\`open-api-disabled\`（未设置令牌）/ \`studio-unavailable\` / \`offline\``,
      ].join('\n')
      : [
        `## Common Error Codes`,
        `- \`400\`: \`invalid-request\` / \`unknown-request-field\` / \`invalid-audio-format\` / \`text-required\``,
        `- \`401\`: \`open-api-unauthorized\` (missing or invalid Bearer token)`,
        `- \`403\`: \`cross-origin-denied\` (cross-origin browser request) / \`calls-disabled\``,
        `- \`404\`: \`audio-not-found\` / \`studio-task-not-found\` / \`invalid-session\``,
        `- \`409\`: \`api-key-not-configured\` / \`speech-engine-changed\``,
        `- \`413\`: \`request-body-too-large\` / \`text-too-long\` / \`speech-too-long\``,
        `- \`415\`: \`json-required\` (missing \`Content-Type: application/json\`)`,
        `- \`503\`: \`open-api-disabled\` (token not set) / \`studio-unavailable\` / \`offline\``,
      ].join('\n'),
  )

  return parts.join('\n\n')
}

export function buildOpenApiAgentPrompt(context: OpenApiCopyContext, scope: OpenApiScope = 'all'): string {
  const base = normalizeBaseUrl(context.baseUrl)
  const rawToken = context.token?.trim()
  const token = rawToken || '<openApiToken>'
  const isZh = context.locale === 'zh'

  const tokenNote = rawToken
    ? (isZh ? `Authorization: Bearer ${token}` : `Authorization: Bearer ${token}`)
    : (isZh
      ? `Authorization: Bearer <openApiToken>（调用前请向用户确认或从环境变量读取，切勿猜测）`
      : `Authorization: Bearer <openApiToken> (ask the user or read from env before calling; do not guess)`)

  const sections: string[] = [
    isZh
      ? [
        `你可以调用本机/局域网的 DSH 音色工坊 Open API 来完成语音查询、合成、多音色剧场制作与主动来电。`,
        ``,
        `## 连接信息`,
        `- Base URL：${base}`,
        `- 请求头：${tokenNote}`,
        `- JSON 接口须附带：Content-Type: application/json`,
        ``,
        `## 调用铁律`,
        `1. 选择 \`provider\` / \`model\` / \`voice\` 前，**必须先调用 \`GET ${CAPABILITIES_SUFFIX}\`** 读取真实可用列表，严禁编造音色 ID。`,
        `2. 严格只传允许的 JSON 字段，未知字段会被拒绝（\`400 unknown-request-field\`）。`,
        `3. 使用 HTTP 客户端/shell 直接调用，不要携带跨域 \`Origin\` 请求头。`,
        `4. 遇到 \`401\` / \`403\` / \`409\` / \`413\` 时立即报告 \`error\` 错误码并停止重试，不要盲目循环请求。`,
      ].join('\n')
      : [
        `You can call the DSH Voice Studio Open API to inspect capabilities, synthesize speech, produce multi-voice audio dramas, and trigger outbound calls.`,
        ``,
        `## Connection`,
        `- Base URL: ${base}`,
        `- Header: ${tokenNote}`,
        `- JSON endpoints require: Content-Type: application/json`,
        ``,
        `## Execution Rules`,
        `1. **Always call \`GET ${CAPABILITIES_SUFFIX}\` first** before choosing \`provider\` / \`model\` / \`voice\`. Never invent voice IDs.`,
        `2. Send only allowed JSON fields; unknown fields fail with \`400 unknown-request-field\`.`,
        `3. Send requests directly from an HTTP client or shell without a cross-origin \`Origin\` header.`,
        `4. Stop and report the returned \`error\` code on \`401\` / \`403\` / \`409\` / \`413\`; do not blindly retry.`,
      ].join('\n'),
  ]

  const includeAll = scope === 'all'

  if (includeAll || scope === 'capabilities') {
    sections.push(
      isZh
        ? `### 能力与音色查询\n- 调用 \`GET ${base}${CAPABILITIES_SUFFIX}\` 获取 \`providers[].ready\`、\`models[].voices[]\` 和 \`http.formats\`。`
        : `### Capabilities & Voices\n- Call \`GET ${base}${CAPABILITIES_SUFFIX}\` to read \`providers[].ready\`, \`models[].voices[]\`, and \`http.formats\`.`,
    )
  }

  if (includeAll || scope === 'open-synthesize') {
    sections.push(
      isZh
        ? [
          `### 单句语音直出（直接拿音频文件）`,
          `- 调用 \`POST ${base}${OPEN_SYNTHESIZE_SUFFIX}\`，Body：\`{"text":"...","format":"wav"}\`（可选 \`provider\`、\`model\`、\`voice\`、\`speechInstruction\`、\`voiceDesignPrompt\`、\`voiceRate\`、\`maxDurationMs\`）。`,
          `- 成功返回 \`200 OK\` 原始音频二进制，直接写入文件。`,
        ].join('\n')
        : [
          `### Direct Speech Synthesis (raw audio bytes)`,
          `- Call \`POST ${base}${OPEN_SYNTHESIZE_SUFFIX}\` with \`{"text":"...","format":"wav"}\` (optional: \`provider\`, \`model\`, \`voice\`, \`speechInstruction\`, \`voiceDesignPrompt\`, \`voiceRate\`, \`maxDurationMs\`).`,
          `- Save the \`200 OK\` binary response directly to disk.`,
        ].join('\n'),
    )
  }

  if (includeAll || scope === 'export-audio') {
    sections.push(
      isZh
        ? [
          `### 音频导出与限时下载（需要下载链接）`,
          `- 调用 \`POST ${base}${EXPORT_SUFFIX}\`（字段同上），返回 \`201\` JSON \`{ audioId, url, expiresAt, size, format, contentType }\`。`,
          `- 用 \`new URL(result.url, response.url)\` 解析最终下载链接，再用 \`GET\` 下载音频（**不要**带 Bearer 令牌，链接 24h 内有效）。`,
        ].join('\n')
        : [
          `### Export & Timed Download (shareable temp URL)`,
          `- Call \`POST ${base}${EXPORT_SUFFIX}\` (same body fields) to get \`201\` JSON \`{ audioId, url, expiresAt, size, format, contentType }\`.`,
          `- Resolve \`new URL(result.url, response.url)\` and fetch via \`GET\` (**without** Bearer header; expires in 24h).`,
        ].join('\n'),
    )
  }

  if (includeAll || scope === 'open-studio') {
    sections.push(
      isZh
        ? [
          `### 多音色合成（录音棚 \`${OPEN_STUDIO_SUFFIX}\`）四步工作流`,
          `1. **检查现状**：调用 \`GET ${base}${OPEN_STUDIO_SUFFIX}\` 查看已有 \`roles\` / \`scripts\` / \`tasks\`，同时结合 \`GET ${CAPABILITIES_SUFFIX}\` 确认可用音色。`,
          `2. **配置角色与剧本**：`,
          `   - 为每个角色调用 \`POST ${base}${OPEN_STUDIO_SUFFIX}\`：\`{"action":"save-role","name":"角色名","provider":"...","model":"...","voice":"...","speechInstruction":"...","voiceRate":1}\`（音色设计模型传 \`voiceDesignPrompt\`）。`,
          `   - 导入剧本推荐用 \`import-script\`：\`{"action":"import-script","title":"标题","text":"旁白（低沉）[停顿 0.6s]：台词\\n角色B（开心）：对白"}\`；或用 \`save-script\` 传 \`lines: [{ roleId, text, speechInstruction?, pauseAfterMs? }]\`（单句 ≤500 字，单剧 ≤300 句）。`,
          `3. **启动后台合成**：调用 \`POST ${base}${OPEN_STUDIO_SUFFIX}\`：\`{"action":"start-task","scriptId":"<scriptId>"}\`（也可直接传 \`title\` + \`lines\`），取得 \`201 { task }\`。`,
          `4. **轮询并导出成品**：轮询 \`GET ${base}${OPEN_STUDIO_SUFFIX}?taskId=<task.id>\` 直到 \`task.status === "completed"\`（若 \`paused\`/\`failed\` 可调 \`resume-task\` 或汇报 \`errorCode\`）；完成后调用 \`{"action":"export-task-audio","taskId":"<task.id>"}\` 获取 \`201\` 限时下载 \`url\`，再 \`GET\` 下载整集拼接 WAV（无需 Bearer）。`,
        ].join('\n')
        : [
          `### Multi-voice Synthesis (Studio \`${OPEN_STUDIO_SUFFIX}\`) 4-Step Workflow`,
          `1. **Inspect**: Call \`GET ${base}${OPEN_STUDIO_SUFFIX}\` for existing \`roles\` / \`scripts\` / \`tasks\`, and cross-check available voices from \`GET ${CAPABILITIES_SUFFIX}\`.`,
          `2. **Prepare Cast & Script**:`,
          `   - Save distinct voices via \`POST ${base}${OPEN_STUDIO_SUFFIX}\`: \`{"action":"save-role","name":"Speaker","provider":"...","model":"...","voice":"...","speechInstruction":"...","voiceRate":1}\` (use \`voiceDesignPrompt\` for VoiceDesign models).`,
          `   - Create the script using \`import-script\`: \`{"action":"import-script","title":"Title","text":"Narrator (calm) [pause 0.6s]: Line\\nHost (excited): Reply"}\`, or \`save-script\` with \`lines: [{ roleId, text, speechInstruction?, pauseAfterMs? }]\` (max 500 chars/line, 300 lines/script).`,
          `3. **Start Task**: Call \`POST ${base}${OPEN_STUDIO_SUFFIX}\` with \`{"action":"start-task","scriptId":"<scriptId>"}\` (or pass \`title\` + \`lines\`) to receive \`201 { task }\`.`,
          `4. **Poll & Export**: Poll \`GET ${base}${OPEN_STUDIO_SUFFIX}?taskId=<task.id>\` until \`task.status === "completed"\` (if \`paused\`/\`failed\`, try \`resume-task\` or report \`errorCode\`). Then call \`{"action":"export-task-audio","taskId":"<task.id>"}\` and \`GET\` the returned download \`url\` (no Bearer) to retrieve the stitched WAV.`,
        ].join('\n'),
    )
  }

  if (includeAll || scope === 'calls') {
    sections.push(
      isZh
        ? [
          `### 外部主动来电与通知（\`${CALLS_SUFFIX}\`）`,
          `- 发起：\`POST ${base}${CALLS_SUFFIX}\`，Body：\`{"sessionId":"<主会话ID>","reason":"简短事由","opening":"接听开场白","mode":"ring","timeout":30,"requestId":"可选幂等ID"}\`（仅通知不拉起麦克风时设 \`"mode":"notify"\`）。`,
          `- 查询/撤销：\`GET ${base}${CALLS_SUFFIX}/<callId>\` 查询状态；\`DELETE ${base}${CALLS_SUFFIX}/<callId>\` 撤销未接听来电。`,
          `- 若返回 \`403 calls-disabled\`，提示用户在「实时通话」开启总开关与「允许外部 API 来电」。`,
        ].join('\n')
        : [
          `### External Calls & Notifications (\`${CALLS_SUFFIX}\`)`,
          `- Create: \`POST ${base}${CALLS_SUFFIX}\` with \`{"sessionId":"<mainSessionId>","reason":"Short reason","opening":"Spoken greeting","mode":"ring","timeout":30,"requestId":"optionalIdempotencyKey"}\` (use \`"mode":"notify"\` for one-line alert without opening the mic).`,
          `- Poll/Cancel: \`GET ${base}${CALLS_SUFFIX}/<callId>\` to check status; \`DELETE ${base}${CALLS_SUFFIX}/<callId>\` to cancel a pending call.`,
          `- If \`403 calls-disabled\` is returned, ask the user to enable Voice Call and Allow external API calls.`,
        ].join('\n'),
    )
  }

  if (includeAll && context.passport) {
    const passportUrl = context.passport.url.replace(/\/+$/u, '')
    const passportHealth = passportHealthFromSynthesizeUrl(passportUrl)
    const pToken = normalizePassportToken(context.passport.token)
    sections.push(
      isZh
        ? `### 备选：终端连接器独立直出端口\n- 若部署环境有外层网页会话门禁，可改用独立端口 \`POST ${passportUrl}\`（健康检查 \`GET ${passportHealth}\`），请求头使用 \`Authorization: Bearer ${pToken}\`，直接返回 HTTP 200 原始音频二进制。`
        : `### Optional: Terminal Connector Standalone Direct Port\n- If a web session guard blocks the main DSH URL, call \`POST ${passportUrl}\` (health: \`GET ${passportHealth}\`) with \`Authorization: Bearer ${pToken}\` for raw HTTP 200 audio bytes.`,
    )
  }

  return sections.join('\n\n')
}

export function buildPassportAgentPrompt(
  url: string,
  lanAddress?: string,
  token?: string,
  locale: OpenApiLocale = 'zh',
): string {
  const normalizedUrl = url.replace(/\/+$/u, '')
  const healthUrl = passportHealthFromSynthesizeUrl(normalizedUrl)
  const rawToken = token?.trim()
  const authToken = rawToken || '<Terminal Connector accessToken>'
  const port = normalizedUrl.match(/^https?:\/\/[^/:]+:(\d+)/iu)?.[1] ?? String(DEFAULT_PASSPORT_SETTINGS.port)
  const lanHint = lanAddress?.trim()
    ? `http://${lanAddress.trim()}:${port}/api/synthesize`
    : ''

  if (locale === 'zh') {
    return [
      `你可以调用终端连接器的独立 HTTP 端口直接合成语音（不经过 DSH 网页会话门禁）。`,
      ``,
      `## 连接信息`,
      `- 合成地址：POST ${normalizedUrl}`,
      `- 健康检查：GET ${healthUrl}`,
      ...(lanHint ? [`- 局域网参考：POST ${lanHint}`] : []),
      `- 鉴权请求头：Authorization: Bearer ${authToken}${rawToken ? '' : '（请使用终端连接器中配置的 accessToken，不要猜测）'}`,
      `- JSON 请求头：Content-Type: application/json`,
      ``,
      `## 调用规则`,
      `1. 先用 \`GET ${healthUrl}\` 确认端口在线并鉴权成功（返回 \`{"ok":true,"adapter":"passport"}\`）。`,
      `2. 调用 \`POST ${normalizedUrl}\`，只传允许的 JSON 字段：\`text\`（必填）、\`format\`（\`wav\` | \`mp3\` | \`silk\`）、\`provider\`、\`model\`、\`voice\`、\`voiceDesignPrompt\`、\`speechInstruction\`、\`voiceRate\`（0.5–2）、\`maxDurationMs\`。`,
      `3. 响应为 \`HTTP 200\` 原始音频二进制与对应 \`Content-Type\`，直接保存或播放即可，无需解析 JSON 字段。`,
      `4. 禁止携带跨域 \`Origin\` 请求头；遇到 \`401\` 或 \`429\` 立即停止重试并提示用户检查访问令牌。`,
    ].join('\n')
  }
  return [
    `You can call the standalone Terminal Connector HTTP port to synthesize speech directly (bypasses DSH web session guards).`,
    ``,
    `## Connection`,
    `- Synthesize: POST ${normalizedUrl}`,
    `- Health check: GET ${healthUrl}`,
    ...(lanHint ? [`- LAN reference: POST ${lanHint}`] : []),
    `- Auth header: Authorization: Bearer ${authToken}${rawToken ? '' : ' (use the accessToken configured in Terminal Connector; do not guess)'}`,
    `- JSON header: Content-Type: application/json`,
    ``,
    `## Calling Rules`,
    `1. Check connectivity with \`GET ${healthUrl}\` (expects \`{"ok":true,"adapter":"passport"}\`).`,
    `2. Call \`POST ${normalizedUrl}\` with allowed JSON fields only: \`text\` (required), \`format\` (\`wav\` | \`mp3\` | \`silk\`), \`provider\`, \`model\`, \`voice\`, \`voiceDesignPrompt\`, \`speechInstruction\`, \`voiceRate\` (0.5–2), \`maxDurationMs\`.`,
    `3. Response is \`HTTP 200\` raw audio bytes with matching \`Content-Type\`; save or play it directly without JSON parsing.`,
    `4. Do not send a cross-origin \`Origin\` header. Stop and report on \`401\` or \`429\`.`,
  ].join('\n')
}

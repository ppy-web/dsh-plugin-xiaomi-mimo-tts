# 开放能力接口

本文件维护 `dsh-xiaomi-tts` 的对外契约。接口变更时应同时更新本文、公开 TypeScript 类型和行为测试。日常配置见[用户手册](https://ppy-web.github.io/dsh-plugin-xiaomi-mimo-tts/#manual)。

## 选择接入方式

| 调用方 | 接口 | 音频如何交付 |
| --- | --- | --- |
| 主动来电 | `vs_tts_call`、`ctx.voiceCall`、HTTP `/calls` | 用户接听后在指定 DSH 主会话内通话 |
| DSH Agent | `vs_tts_synthesize`、`vs_tts_speak`、`vs_tts_speech_mode` | 宿主文件或会话交付适配器 |
| DSH 宿主插件 | `ctx.speechSynthesis`，类型入口 `dsh-xiaomi-tts/host-api` | Buffer、托管文件或自定义交付渠道 |
| DSH 插件编排录音棚 | 宿主 `/director --request-id` 和 `ctx.speechStudio.getDirectorRequest()` | 通过任务 ID 读取录音棚成品 WAV |
| DSH 浏览器插件 | `ctx.xiaomiMimoTts`，类型入口 `dsh-xiaomi-tts/client-api` | 在当前浏览器播放 |
| 独立程序、手机或硬件 | HTTP 能力查询、导出接口与限时下载 URL | 下载 MP3 / WAV / SILK 文件 |

默认入口 `dsh-xiaomi-tts` 提供宿主服务与 Web 路由。无 Web 的 profile 可使用 `dsh-xiaomi-tts/host`，只提供宿主服务；两种入口在同一服务作用域二选一。合成与语音交付类 Agent 工具需要在预设中另行挂载 `dsh-xiaomi-tts/speech-agent`。

## 宿主插件接口

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from 'dsh-xiaomi-tts/host-api'

export const inject = ['speechSynthesis']

export async function apply(ctx: Context) {
  const capabilities = ctx.speechSynthesis.capabilities()
  const audio = await ctx.speechSynthesis.synthesize({
    text: '欢迎回来。',
    format: 'wav',
  })
  // audio.data 是 Buffer，可交给自己的上传、存储或播放逻辑。
  ctx.logger.info(`${capabilities.provider}: ${audio.data.length} bytes`)
}
```

| 方法 | 契约 |
| --- | --- |
| `capabilities()` | 读取当前保存的服务商、模型、音色及功能支持情况，不发起上游请求。返回结构见下方能力查询。 |
| `currentProvider()` | 返回当前有效服务商 ID；用户可在内置服务商与已注册外部服务商之间选择。 |
| `supportsAudioTags()` | 当前服务商与模型是否支持正文内音频标签。 |
| `prepareSynthesis(options?)` | 在宿主内解析完整音频合成选项，返回实际 `provider`、`format`、`engineRevision`、`configFingerprint`，以及可确定的 `model` 和 `voice`。不接收正文，也不调用上游。 |
| `synthesize(request)` | 返回 `SpeechAudio`：`data: Buffer`、`text`、`provider`、`format`、`contentType`、可选 `durationMs`。不写文件。 |
| `exportAudio(request)` | 返回 `SpeechArtifact`：`path`、`size`、`format`、`contentType`、可选 `durationMs` 与幂等的 `remove()`。不会自动生成下载 URL。 |
| `registerDelivery(adapter)` | 注册 `{ id, format, check?, send }`，返回注销函数。`file` 是保留 ID。 |
| `deliver(request, id, context)` | 合成并通过指定适配器交付。`context` 包含 `agent`、`signal`、可选 `automatic`。 |
| `hasDelivery(id)` / `setDeliveryEnabled(id, enabled)` | 查询交付是否可用，或启停渠道。停用会取消该渠道的待处理任务。 |
| `isAutomaticDeliveryEnabled(id)` / `setAutomaticDeliveryEnabled(id, enabled)` | 查询或控制自动交付；关闭只取消自动任务，保留显式请求。 |

`SpeechRequest` 的通用字段：

| 字段 | 类型与含义 |
| --- | --- |
| `text` | 必填字符串，按所选服务商规则清理后合成。 |
| `provider` | 可选 `xiaomi` / `doubao` / `fish` / `breeze` / 已注册的 `external:*` ID；省略时使用当前有效引擎。显式指定服务商时使用其保存配置，与日常选择无关。 |
| `engineRevision` | 可选引擎状态版本。浏览器请求携带此值；过期返回 `speech-engine-changed`，不会改用其他引擎执行。 |
| `expectedConfigFingerprint` | 可选，仅宿主完整音频合成使用。传入 `prepareSynthesis()` 返回的指纹，配置不匹配时在查缓存和请求上游前返回 `speech-engine-changed`（409）。 |
| `model` / `voice` | 按请求覆盖模型或音色。省略 `voice` 时读取所选模型对应的已保存音色。模型和音色列表见 `capabilities().providers[].models`。 |
| `speechInstruction` | 本次语气、情绪、方言等自然语言指令，不写回设置；支持小米、豆包标准音色和 Breeze（Fish Audio 不使用此字段）。空字符串清除本次请求的默认指令。 |
| `voiceDesignPrompt` | 小米 VoiceDesign 的本次声音描述。 |
| `voiceRate` | 豆包、Fish Audio、Breeze 的服务端语速，范围 0.5–2。 |
| `format` | `mp3` / `wav` / `silk`。内置服务商沿用宿主配置。 |
| `maxDurationMs` | 可选正数，要求 WAV / SILK；在交付前检查真实时长，超限拒绝，不截断。 |
| `signal` | 宿主插件传入的 `AbortSignal`，用于取消。 |

#### 内置模型与声音标签

- 豆包的 `seed-tts-2.0`、`seed-icl-2.0` 和 `doubao-seed-tts-3.0` 分别对应标准、复刻和 3.0 音色。3.0 使用[专属音色](https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh)。已知的跨模型音色 ID 返回 `voice-unavailable`。3.0 双向流式合成支持[中英文方括号标签](https://docs.volcengine.com/docs/doubao-voice/audio-emotion-tag-inline-best-practices?lang=zh)，例如 `[开心]` 和 `[chuckles]`。复刻 2.0 不发送 `speechInstruction`。
- Fish Audio 默认使用 `s3-pro-free`，也可选择 `s3-pro`、S2.1 系列或 `drama-3`。留空 `voice` 使用默认声线。S3 Pro 和 S2.1 Pro 支持 `[happy]`、`[sighing]` 等英文标签。
- Breeze 支持 `breeze-tts-2`、`breeze-tts-2-multilingual`（51 种语言）和 `breeze-tts-2.6`（支持双向流式实时朗读）。使用与正文语言匹配的[固定标签](https://docs.breezeblue.ai/guides/audio-tags)。
- 小米 `mimo-v2.5-tts` 支持内联声音标签。音色设计模型使用 `voiceDesignPrompt` 和 `speechInstruction`。

以下请求使用已配置的豆包密钥，指定 3.0 音色和本次表达方式。

```json
{
  "provider": "doubao",
  "model": "doubao-seed-tts-3.0",
  "voice": "multi_female_tuanzi_v3_uranus_bigtts",
  "speechInstruction": "语气轻松自然",
  "text": "[开心]欢迎回来！[轻笑]准备好了吗？",
  "format": "wav"
}
```
| `splitLongText` | 仅渠道 `deliver()` 使用；设为 `true` 后按服务商单次限制分段，依次合成并发送。不合并成一个文件。 |

请求不接受服务商密钥、上游地址或输出路径。单次覆盖不改变保存的配置。托管文件位于宿主用户目录下的 `.dsh-xiaomi-tts/audio`，超过 24 小时后由启动及每小时清理任务删除；应及时取走需要长期保留的文件。

`configFingerprint` 是按实际合成配置生成的不透明值，不含凭据、上游地址、正文或提示词原文。调用方可把它和正文一起作为音频缓存键。普通整段合成会合并配置、正文和限制相同的并发请求。每个调用方可独立取消，所有等待者都取消时才会终止上游请求。传入 `bypassCache: true` 可跳过缓存和并发复用。外部服务商的指纹仅在当前服务实例内复用。预读和合成应传相同的覆盖项，例如指定的 `format`、`voice` 和 `voiceRate`。

```ts
const options = { format: 'wav' } as const
const prepared = ctx.speechSynthesis.prepareSynthesis(options)
const audio = await ctx.speechSynthesis.synthesize({
  ...options,
  text: '欢迎回来。',
  engineRevision: prepared.engineRevision,
  expectedConfigFingerprint: prepared.configFingerprint,
})
```

适配器的 `check(context)` 在合成前检查渠道前提，`send(audio, context)` 负责会话路由、权限及发送后的临时文件清理。用 `ctx.effect(() => ctx.speechSynthesis.registerDelivery(adapter))` 绑定注销。遵守取消信号，发送失败、部分成功或结果不明时不要自动重发。

Agent 集成还会发出 `speech/delivered` 和 `speech/failed` 事件，载荷包含 `agent`、交付结果或错误码、`automatic`。直接调用 `synthesize()` / `exportAudio()` 不会发出这些会话事件。

## 关联导演请求与录制任务

在专用的空闲 DSH 会话中，通过宿主命令接口提交带 `--request-id` 的导演指令。正文可随命令提交，也可使用宿主命令的附件参数。需要自动录制时，明确要求导演保存剧本并开始录制。

```text
/director --request-id chapter-42-v1 根据附件保留旁白和对白，编排多角色剧本，保存并开始录制。
```

`requestId` 由调用方生成，在当前 DSH profile 内唯一，可用 1–80 个 ASCII 字母、数字、下划线或连字符。用同一 ID、相同指令和同样顺序的附件重试，会复用原请求，不再启动一次导演生成。改变素材或指令应使用新 ID，同 ID 内容不同会返回 `studio-director-request-conflict`。

命令回执表示提交成功。通过 `ctx.speechStudio.getDirectorRequest(requestId)` 读取 `StudioDirectorReceipt`，可配合 `ctx.speechStudio.subscribe(listener)` 在状态变更时重新查询。使用 HTTP 的调用方可发送 `GET /plugins/xiaomi-mimo-tts/open-studio?requestId=chapter-42-v1`，携带 `Authorization: Bearer <openApiToken>`，响应形状为 `{ request: StudioDirectorReceipt }`。未知 ID 返回 `404` 和 `studio-director-request-not-found`。

| 回执字段 | 含义 |
| --- | --- |
| `requestId` | 提交时使用的 ID。 |
| `scriptIds` | 此次导演回合成功保存的剧本，按保存顺序排列。 |
| `taskIds` | 此次导演回合成功创建的录制任务，按提交顺序排列。每个剧本在同一请求中只提交一个录制任务。 |
| `status` | `generating` 表示正在生成。`submitted` 表示导演回合结束且每份剧本都已创建录制任务。`incomplete` 表示回合结束时仍缺剧本或任务。`failed` 表示导演回合失败。`interrupted` 表示取消或宿主中断了生成。 |

回执与剧本、任务一起保存在当前 profile。生成失败或中断时，仍可凭回执取回已保存的剧本和已提交的任务。收到 `submitted` 后，继续按 `taskIds` 检查录制状态，需要整批播放时等全部任务进入 `completed`。宿主插件可调用 `getTaskAudioFile(taskId)`，同源播放器可读取 `/plugins/xiaomi-mimo-tts/studio/audio?taskId=…`，独立 HTTP 调用方可用 `/open-studio` 的 `export-task-audio` 操作获取下载链接。多任务可通过各自的 `scriptId` 对应回执中的剧本顺序。

## HTTP 接入与鉴权

以下新增接口使用同一组前缀：`/plugins/xiaomi-mimo-tts`。若 DSH 部署在 `/dsh/` 等子路径，需在前面加部署前缀。

在音色工坊的「开放与连接 → 开放接口」中可直接输入或点击「生成令牌」，点击底部「保存」后立即热生效，无需重启；卡片内也提供接口地址、令牌复制和 `curl` 示例命令。若无网页访问，仍可在宿主 profile 的 `cordis.patch.yml` 中找到默认 Web 插件条目并设置 `openApiToken`，重载或保存配置后生效：

```yaml
openApiToken: '替换为自行生成的长随机访问令牌'
```

它独立于服务商 API Key，默认空值表示 HTTP 能力查询、音频导出和 `/open-studio` 开放接口关闭（可在网页设置点击「清空关闭」后保存，或将配置置空）；宿主插件接口不受影响。

能力查询和导出请求都必须携带 `Authorization: Bearer <openApiToken>`，包括同源浏览器请求。来自其他 Origin 的浏览器请求会被拒绝，接口不提供跨域 CORS。无 Origin 的独立程序可携带令牌调用。接口沿用 DSH Web 的监听地址和部署访问控制，不会另开端口；远程设备需要能够访问该地址。通过网络传输令牌时使用 HTTPS。

下载 URL 自带随机访问凭据，不需要再附加此 Bearer 令牌。知道完整 URL 的人可在有效期内下载，宿主或反向代理自己的登录控制仍然适用。

### 查询能力

```http
GET /plugins/xiaomi-mimo-tts/capabilities
Authorization: Bearer <openApiToken>
```

返回 JSON，状态码 `200`。宿主 `capabilities()` 也返回同样的基础字段，HTTP 额外返回 `http`：

| 字段 | 含义 |
| --- | --- |
| `provider` | 保存的当前服务商。 |
| `formats` | 当前有效引擎支持的完整音频格式，以及由 WAV 转换的 `silk`。 |
| `providers[]` | 仅包含已启用且已配置有效 API Key 的内置服务商（或已就绪的 `external:*` 服务商）。 |
| `providers[].id` | `xiaomi` / `doubao` / `fish` / `breeze`，以及当前已就绪的 `external:*`。 |
| `providers[].configured` | 是否保存了非空密钥。 |
| `providers[].ready` | 当前保存的密钥格式、音色等是否通过本地校验。 |
| `providers[].unavailableReason` | 未就绪时的稳定错误码，例如 `voice-required`。 |
| `providers[].selectedModel` / `selectedVoice` | 该服务商当前选中的模型与音色 ID。 |
| `providers[].maxTextLength` | 清理后单次文本上限；Breeze 还会取插件上限与 1000 的较小值。 |
| `providers[].models[]` | 仅包含该服务商当前选中的模型（避免多模型共用音色时重复列出），结构见下表。 |
| `http.formats` | 当前引擎完整二进制 `/synthesize` 支持的格式。内置服务商为 MP3 / WAV，外部必需 WAV、可选 MP3。 |
| `http.exportFormats` | 当前引擎可导出的格式，包含其完整音频格式及基于 WAV 转换的 SILK。 |
| `http.downloadTtlMs` | 下载 URL 的有效期，当前为 86400000 毫秒（24 小时）。 |

每个模型对象包含：

| 字段 | 含义 |
| --- | --- |
| `id` | 模型 ID。 |
| `voices[]` | 内置推荐音色或外部适配器提供的目录，每项包含 `id`、`name`，可额外提供 `language`（`zh` / `en` / `ja` / `ko`）、`gender`（`female` / `male`）和 `ageGroup`（`child` / `teen` / `young` / `adult` / `middle` / `elder`）。 |
| `customVoice` | 是否支持传入自定义或复刻音色 ID。豆包复刻模型的清单为空，需使用自己的复刻 ID。 |
| `voiceDesign` | 是否支持声音描述生成。 |
| `speechInstruction` | 是否支持自然语言语音指令。 |
| `audioTags` | 是否支持正文内服务商特定的音频标签。 |
| `voiceRate` | 是否支持服务端语速参数。 |
| `streaming` | 现有 Web SSE 接口是否支持该模型的流式输出。 |
| `duplex` | 现有 WebSocket 接口是否支持持续输入文字，支持豆包。 |

查询不消耗合成请求，不返回密钥、上游地址或保存的声音描述与指令。`ready` 不代表已验证上游账户、额度或音色权限，也不代表浏览器自动朗读已开启。未开启开关、未配置有效密钥或未就绪的服务商，以及各服务商当前未选中的模型，都不会出现在开放能力清单中。浏览器本地语音和 MOSS 由客户端提供。

小米的 `selectedModel` 可能是用于浏览器策略的 `browser-local-fallback`；它不是独立云端模型，不列入 `models`。宿主完整合成会按现有逻辑使用 MiMo 预置模型，调用方也可显式选择清单中的模型。

### 直接合成并返回音频二进制（HTTP 200）

```http
POST /plugins/xiaomi-mimo-tts/open-synthesize
Authorization: Bearer <openApiToken>
Content-Type: application/json

{"text":"欢迎回来。","format":"wav"}
```

请求字段、大小上限与校验规则同下方 `/export-audio`。区别在于成功直接返回 `HTTP 200`、对应 `Content-Type` 与原始音频二进制（WAV / MP3 / SILK），不写临时文件、不占 256 个限时下载名额，适合需要单次直出音频的外部程序或自定义 HTTP 客户端（注：若部署在带外层路由守卫的环境，如手机端内置引擎，需先通过该环境的会话校验或等待宿主放行 `auth: 'anonymous'` 路由）：

* **地址**：`http://<主机或局域网IP>:<端口>/plugins/xiaomi-mimo-tts/open-synthesize`
* **方法**：`POST`
* **请求头**：`Authorization: Bearer <openApiToken>`
* **请求体**：`{"text": "{text}", "format": "wav"}`
* **音频**：`HTTP 200` 原始音频二进制（无需解析 JSON 链接）

此外，若启用了 `dsh-xiaomi-tts/passport` 组件（默认监听 `127.0.0.1:3101`，可在组件设置中修改地址、端口与 `accessToken`），该独立端口同样提供 `POST /api/synthesize`（携带 `Authorization: Bearer <accessToken>`），**不经过 DSH 网页会话门禁**，适合在带外层路由守卫的环境（例如手机端内置引擎）中由本机自定义 HTTP 客户端直接调用；音色工坊「开放接口」下方已提供状态展示与「复制 HTTP 配置」按钮。

### 导出音频并获取下载 URL

```http
POST /plugins/xiaomi-mimo-tts/export-audio
Authorization: Bearer <openApiToken>
Content-Type: application/json

{"text":"欢迎回来。","format":"wav"}
```

接受前述请求字段中的 `text`、`provider`、`engineRevision`、`model`、`voice`、`voiceDesignPrompt`、`speechInstruction`、`voiceRate`、`format`、`maxDurationMs`。其他字段拒绝；不接受文件路径、密钥、上游地址、`signal` 或 `splitLongText`。正文上限为 128 KiB，文本另受服务商单次限制。超长的单次导出返回 `text-too-long`。客户端断开会取消待处理合成。

成功返回 `201`，以下为结构示例：

```json
{
  "audioId": "<随机不透明标识>",
  "url": "audio/<随机不透明标识>",
  "expiresAt": "<ISO 8601 到期时间>",
  "size": 48044,
  "format": "wav",
  "contentType": "audio/wav",
  "durationMs": 1000
}
```

`durationMs` 可能省略；MP3 通常不提供时长。返回结果没有本地路径。**`url` 相对于导出响应 URL 解析**，不能直接拼接到站点根路径；这样可保留反向代理子路径：

```js
const response = await fetch(`${dshBaseUrl}/plugins/xiaomi-mimo-tts/export-audio`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${openApiToken}`,
    'content-type': 'application/json',
  },
  body: JSON.stringify({ text: '欢迎回来。', format: 'wav' }),
})
const result = await response.json()
if (!response.ok) throw new Error(result.error)
const downloadUrl = new URL(result.url, response.url)
// 将 downloadUrl.href 交给自己的下载器或目标设备。
```

### 下载音频

```http
GET /plugins/xiaomi-mimo-tts/audio/<audioId>
```

支持 `GET` 和 `HEAD`。成功返回 `200`、相应音频 Content-Type、Content-Length 和附件文件名；`GET` 返回音频二进制。当前不提供 Range 分段下载。未知、过期或文件已删除的 URL 返回 `404`，不会按请求路径读取任意文件。

URL 最长有效 24 小时。过期后立即拒绝下载，文件由定期任务清理；插件卸载、重载或宿主重启会提前使既有 URL 失效。宿主同时保留最多 256 个有效下载，达到上限时新的导出返回 HTTP 503 和 `speech-download-limit`，已发布的链接继续有效。下载多次不会重复合成。下载 URL 是临时交付凭据，不应放进公开日志或长期存储。

### 错误

新增管理接口的错误响应为 `{ "error": "稳定错误码" }`，不暴露服务商原始错误正文。

| 状态码 | 常见错误码 |
| --- | --- |
| `400` | `invalid-request`、`invalid-json`、`unknown-request-field`、`text-required`、`invalid-provider`、`invalid-model`、`invalid-audio-format`、`invalid-duration-limit` |
| `401` | `open-api-unauthorized`：缺少或错误的 Bearer 令牌。 |
| `403` | `cross-origin-denied`：跨域浏览器请求。 |
| `404` | `audio-not-found`：下载不存在或已过期。 |
| `405` | `method-not-allowed`。 |
| `409` | `api-key-not-configured`。 |
| `413` | `request-body-too-large`、`text-too-long`、`speech-too-long`。 |
| `415` | `json-required`。 |
| `503` | `open-api-disabled`：尚未设置访问令牌。 |
| `5xx` | 合成、上游、超时或存储失败；依据 `error` 判断。 |

服务商错误码可能随能力增加而扩展。取消、发送受限、部分交付或发送结果不明时不要自动重发。

## 现有 Web 音频路由

以下是插件自身 Web 客户端使用的路由，沿用原有宿主访问策略，**不由 `openApiToken` 新增鉴权保护**。对独立程序，优先使用上面的管理接口。发布 DSH 到外网时，访问控制需覆盖整个宿主。

| 路由（同一前缀） | 能力 |
| --- | --- |
| `POST /synthesize` | 返回完整 MP3 / WAV 二进制，参数为通用合成选择字段。 |
| `POST /synthesize-stream` | 默认返回 SSE，每个音频事件的 Base64 位于 `choices[0].delta.audio.data`，成功流以 `data: [DONE]` 结束。请求头 `Accept: application/octet-stream` 可直接获取二进制音频。两种响应都使用 24 kHz 单声道 PCM16 小端格式，超过 `maxWavAudioBytes` 会中止。 |
| WebSocket `/synthesize-duplex` | 仅豆包；必须发送匹配宿主的 Origin。依次发送 `start`（可带 `selection`）、等待 `ready`、发送多条 `text`、发送 `finish`；二进制消息为 PCM，`done` 表示完成，`cancel` 取消。 |
| `GET /api-key-status?provider=...` | 查询服务商密钥配置状态，不返回密钥。 |
| `POST /moss/probe`、`POST /moss/synthesize` | 探测本地 MOSS 服务、合成 WAV，详见用户手册。 |
| `GET /studio/state`、`GET /studio/events`、`POST/DELETE /studio/roles`、`POST/DELETE /studio/scripts`、`POST/DELETE /studio/tasks`、`GET /studio/audio?taskId=...` | 录音棚同源管理与实时 SSE 状态推送，音频路由支持 HTTP `Range` 分段拖拽回放与 `?download=1` 下载。纯文本导入超限返回 HTTP 413，响应中的 `lineNumber` 是原文行号。 |
| `GET /studio/events?progress=1&instance=…&revision=…` | 用 `/studio/state` 的 `instanceId` 和 `revision` 订阅增量。初始版本一致时 `progress` 为 `null`。同一任务的进度事件携带 `instanceId`、`revision`、`storageBytes` 和 `progress`，其中任务的 `lines` 只含状态、错误和时间字段，按原下标合并。跨任务、剧本变更或实例更换时发送完整快照。 |
| `POST /studio/preview` | 接受 `roleId`、`text` 和可选的 `speechInstruction`，按指定角色的配置生成试听 WAV。 |
| `GET/POST /open-studio`（需 Bearer 令牌） | 沿用 `openApiToken` 鉴权的录音棚开放管理接口，支持查询状态、任务和导演请求回执，以及 `save-role`、`save-script`、`import-script`、`start-task`、`pause-task`、`resume-task`、`cancel-task`、`delete-task` 与 `export-task-audio`（生成受控下载 URL）。 |

## 主动来电

默认 Web 入口提供来电能力。在音色工坊「导播台 → 语音通话」打开总开关和所需授权并保存。双向通话还需配置宿主语音输入。Agent 和宿主插件共用「允许 Agent 主动来电」，默认开启。HTTP 独立使用「允许外部 API 来电」和 `openApiToken`，默认关闭。接听和拒绝仅在 DSH 客户端提供。

### Agent 和宿主插件

启用后，Web 插件向宿主工具服务注册 `vs_tts_call`，仍受预设工具权限限制；QQ 语音助手预设只在 QQ 会话的回合套用 QQ 工具白名单，在 DSH 桌面新建的普通会话中直接使用该预设时按宿主权限可用。参数为 `{ reason, opening?, timeout?, mode? }`。目标固定为调用 Agent 所在主会话，子 Agent 不可发起。`mode` 默认为 `ring`；`notify` 只展示事由并尝试播报 `opening` 的首行，不开启麦克风或识别器。客户端确认展示后工具可收到 `reported`，文字通知不依赖语音合成成功。用户可主动选择升级为双向通话。

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from 'dsh-xiaomi-tts/host-api'

export const inject = ['voiceCall']

export async function notify(ctx: Context, sessionId: string) {
  const call = ctx.voiceCall.invite({ sessionId, reason: '构建已完成', opening: '构建通过了，要听一下测试结果吗？' })
  return ctx.voiceCall.waitForAnswer(call.callId)
}
```

`get(callId)` 查询当前状态，`cancel(callId)` 仅能撤销响铃中的来电。`waitForAnswer(callId, signal?)` 返回接通时或接通前结束时的回执。等待中取消信号会撤销仍在响铃的来电。

### HTTP 调用

所有请求沿用上文的部署前缀、Bearer 鉴权与同源限制。请将示例中的会话 ID 换成用户可访问的已有 DSH 主会话 ID。

```http
POST /plugins/xiaomi-mimo-tts/calls
Authorization: Bearer <openApiToken>
Content-Type: application/json

{
  "sessionId": "<session-id>",
  "reason": "项目构建完成",
  "opening": "构建通过了，要听一下测试结果吗？",
  "timeout": 30,
  "requestId": "build-2026-12-16-01"
}
```

- `sessionId` 和 `reason` 必填，分别最多 256 和 120 个字符。`opening` 最多 500 个字符，省略时朗读事由。开场白不会作为用户消息写入会话，调用方无法获取麦克风音频或转写。
- `timeout` 是响铃秒数，取 5 到 60 的整数，默认 30。接听后另有最多 30 秒的连接时间。
- 可选 `requestId` 最多 128 个字符。同一来源和会话的相同请求 ID 复用原来电。用于查状态和去重的最近 100 条回执只保存在内存，重启后清空。
- 创建成功返回 HTTP 202 和 `{ "callId": "...", "status": "ringing", "expiresAt": 1797388830000 }`。`expiresAt` 是响铃截止时间，单位为 Unix 毫秒。用 `GET /plugins/xiaomi-mimo-tts/calls/<callId>` 查询，用 `DELETE` 撤销尚未接听的 HTTP 来电。查询和撤销成功返回 HTTP 200 和同样结构的回执。
- POST 也接受可选 `mode: "notify"`。忙线时，有效请求可返回 `queued`。尚未接听的排队、响铃或通知可撤销。通话可经历 `ringing` 或 `notifying`，再进入 `connecting`、`connected`、`ended`。`notifying` 的卡片可在工具收到 `reported` 后继续提供接通入口。终态还包括 `declined`、`missed`、`cancelled`、`failed`、`expired`、`suppressed` 和 `offline`。只有客户端确认展示过响铃界面才可成为 `missed`。
- 没有在线客户端时创建仍返回 503 `offline`；双向识别器未就绪返回 503 `unavailable`；未授权返回 403 `calls-disabled`；目标不存在、已归档或不是主会话返回 404 `invalid-session`。不可访问的会话不会在其他会话接通。已接通的来电允许 15 秒内恢复同一 SSE 连接；本机麦克风或音频失权仍会停通话。

## Agent 工具

| 工具 | 行为与返回 |
| --- | --- |
| `vs_tts_call` | 在当前主会话[发起来电](#主动来电)，返回 `{ callId, status, expiresAt }`。 |
| `vs_tts_synthesize` | 生成 MP3 / WAV / SILK，返回 `{ path, format, size }`，不会自行发送到聊天，也不会生成下载 URL。 |
| `vs_tts_speak` | 在已接入传声筒的 QQ 回合中发送语音，其他会话按预设配置交付。返回 `{ adapter, path?, messageId?, target? }`，默认 `file` 适配器导出 WAV。 |
| `vs_tts_qqbot_voice` | 已核验 QQ 回合中以 `action: list/status/select/reset` 管理管理员允许的音色；`select` 使用列表返回的 `voiceId`，`select/reset` 的 `scope` 为 `turn` 或 `conversation`。 |
| `vs_tts_qqbot_memory` | 在当前 QQ 会话中保存、查询、删除、暂停或恢复记忆。 |
| `vs_tts_qqbot_search_meme` / `vs_tts_qqbot_send_meme` | 搜索或发送 QQ 表情包。搜索结果中的 `candidateId` 仅用于本轮最近一次搜索。 |
| `vs_tts_speech_mode` | `mode` 为 `manual` / `auto` / `status`，控制当前会话的通用自动语音。QQ 自动发送使用宿主的 QQ Bot 来源开关。 |
| `vs_tts_inspect` / `vs_tts_save_role` / `vs_tts_save_script` / `vs_tts_import_script` / `vs_tts_task_control` | 通过宿主 `/director` 斜杠指令按会话渐进披露（亦可通过 `dsh-xiaomi-tts/studio-agent` 单独组合），用于查询已配置引擎与录音棚状态、维护全局角色库与多角色剧本，以及启停或查询常驻后台合成任务。 |

QQ 的 `vs_tts_speak` 接受 `text` 和可选的 `provider`、`speechInstruction`、`replyWithText`。语音发送成功后默认结束本轮；用户同时要求文字时，传 `replyWithText: true` 留出文字回复。其他会话的工具还允许模型、音色等参数。切换服务商重试需使用另一服务商已保存的凭据，不能借导出接口绕过渠道权限。

QQ 的 `vs_tts_speak` 和自动发送使用 `vs_tts_qqbot_voice` 在该回合或私聊／群选定的音色，否则使用宿主默认音色。工具只返回管理员允许的名称、ID、服务商和模型，不返回密钥或音色设计提示词；音色无法使用且尚未开始发送时，会尝试默认音色并在语音中说明。

### 工具名称迁移

插件只注册新名称。升级时请同步更新自定义提示词、技能、脚本及工具允许和拒绝列表。例如，在 `run_code` 中使用 `await tools.vs_tts_call({ reason: "测试通话" })`。HTTP 路径、宿主服务、`/director` 命令和外部 QQBot 工具名称保持不变。

| 原名称 | 新名称 |
| --- | --- |
| `voice_call` | `vs_tts_call` |
| `speak` | `vs_tts_speak` |
| `synthesize_speech` | `vs_tts_synthesize` |
| `speech_mode` | `vs_tts_speech_mode` |
| `studio_inspect` | `vs_tts_inspect` |
| `studio_save_role` | `vs_tts_save_role` |
| `studio_save_script` | `vs_tts_save_script` |
| `studio_import_script` | `vs_tts_import_script` |
| `studio_task_control` | `vs_tts_task_control` |
| `qqbot_voice` | `vs_tts_qqbot_voice` |
| `qqbot_memory` | `vs_tts_qqbot_memory` |
| `qqbot_search_meme` | `vs_tts_qqbot_search_meme` |
| `qqbot_send_meme` | `vs_tts_qqbot_send_meme` |

## 宿主会话语音能力

插件通过 Cordis 的 `speechSynthesis` 服务发现会话语音能力。传声筒启用后注册 `qqbot` 适配器，格式为 `silk`。宿主预设选入 QQ 会话后，传声筒会在正常 QQ 回合上接入按需和自动交付。

```ts
import type {} from 'dsh-xiaomi-tts/host-api'

// ctx 为注入了 speechSynthesis 的 Cordis 上下文。
const delivery = ctx.speechSynthesis.conversationDelivery?.('qqbot')
const automatic = delivery?.automatic === true
```

`conversationDelivery(id)` 在组件停用、适配器不可用或未声明会话能力时返回 `undefined`。`policy.supports(agent, signal)` 检查当前 Agent 的发送前提，`policy.limits()` 读取实时字数与时长限制。实际发送仍经过 `qqbot_send_file` 的目标解析和宿主工具权限。

## 浏览器播放服务

```ts
import type { XiaomiMimoTtsService } from 'dsh-xiaomi-tts/client-api'

const tts = ctx.get('xiaomiMimoTts') as XiaomiMimoTtsService | undefined
tts?.play('欢迎回来')
// tts?.stop()
```

动态获取可选服务，插件未安装或未就绪时跳过。`play(text)` 尽力播放并立即返回，不向调用方抛错；新的播放会中断当前朗读。播放使用当前保存的服务商、模型和音色，小米音色设计模型通过完整音频合成，较长文本分段播放。播放不受播报来源开关控制，仍受插件启用状态及播放条件限制。`stop()` 幂等停止此服务的播放。两者都不返回音频或播放结果；需要音频内容时使用宿主合成或 HTTP 导出接口。

可视化插件可以通过 `tts?.getPcmPlaybackSource?.()` 获取当前网页正在输出的流式 PCM 分析节点。等待首帧、暂停、播完或停止时返回 `null`。使用节点所属的 `AudioContext` 接入分析器，关闭分析器到扬声器的连接。撤销接入时只断开自己的分析分支，无需关闭播放方的 `AudioContext`。旧版本可不提供此方法，浏览器内置朗读和媒体文件播放无 PCM 节点。

## 外部服务商插件接管

服务商插件负责配置和调用上游，本插件负责播放、历史、下载、取消和渠道交付。

外部插件注入 `speechSynthesis`，仅在用户打开其接管开关时注册；默认关闭。`registerProvider(adapter, { activate })` 返回幂等注销函数，用 `ctx.effect()` 绑定生命周期。用户主动开启接管时传 `activate: true`，恢复已开启的插件时传 `activate: false` 以尊重上次手动选择。仅允许一个外部注册者，冲突返回 `external-provider-conflict`。已选外部服务商但未就绪时不会静默切回内置服务。

```ts
import type { ExternalSpeechProvider } from 'dsh-xiaomi-tts/host-api'
import { TtsProviderError } from 'dsh-xiaomi-tts/host-api'

export const inject = ['speechSynthesis']

// adapter 在外部插件中实现，并读取该插件自己的配置。
ctx.effect(() => ctx.speechSynthesis.registerProvider(adapter, { activate: false }))
```

`ExternalSpeechProvider` 接口：

| 字段或方法 | 契约 |
| --- | --- |
| `apiVersion` | 固定 `1`。 |
| `id` | 稳定的 `external:<plugin-id>`；后缀由小写字母、数字、点、下划线和连字符组成，最长 120 字符。 |
| `getSnapshot()` | 返回 `{ name, ready, formats, maxTextLength, unavailableReason?, modelName?, voiceName? }`。名称必填；单次文本上限是正整数；支持可选 `models`、`selection`、`configurationId`、`configurations`、`managementPath`、`managementBundle`，详见下方目录契约。凭据和地址留在外部插件。 |
| `subscribe(listener)` | 配置、就绪状态或能力变化时通知监听者，返回注销函数；每次通知使主插件推进状态版本并取消旧任务。 |
| `synthesize({ text, format, signal })` | 返回 `Promise<{ data: Uint8Array, format: 'wav' \| 'mp3' }>`。每次请求固定本次配置；响应必须符合请求格式。 |
| `streamPcm?({ text, signal })` | 可选 `AsyncIterable<Uint8Array>`，仅输出 24 kHz 单声道有符号小端 PCM16，不带 WAV 头。不实现时使用完整音频分段播放。 |
| `selectConfiguration?(configurationId, { signal })` | 可选。按已声明的配置 ID 切换，并使 `getSnapshot()` 在方法完成时返回新的 `configurationId`。 |

`formats` 必须包含 `wav`，可额外包含 `mp3`。WAV 必须是有效的未压缩 PCM，允许有效采样率及 8/16/24/32 位采样。SILK 由本插件基于 WAV 转换，外部插件无需实现。默认合成有 MP3 则使用 MP3，否则使用 WAV；显式请求不支持的格式返回 `audio-format-unsupported`。

声明模型目录及当前选择的适配器支持本次 `model`、`voice`、`speechInstruction` 覆盖；模型和音色必须存在且匹配，指令必须符合模型能力及可选枚举。无目录的旧适配器仍拒绝这些覆盖。`voiceDesignPrompt`、`voiceRate` 始终返回 `external-option-unsupported`；音量与播放语速在播放端应用。单次覆盖不写回配置。默认 Agent 调用应省略覆盖及 `provider`；显式内置服务商保持原契约。

外部插件可抛出公开的 `TtsProviderError('external-auth-failed', undefined, 401)` 等稳定错误。外部错误只透传合法错误码及状态码，不透传错误说明、请求 ID、上游正文或任意异常内容。取消信号应传入网络请求并终止读取；主插件同时约束超时和音频大小。

### 当前有效引擎和浏览器同步

宿主新增 `engineState()`、`subscribeEngine(listener)` 和 `resolveProvider(request)`。状态字段为 `provider`、`revision`、`name`、`ready`、`formats`、`maxTextLength`、`streaming` 及可选展示名称和未就绪错误码；引擎 ID 使用公开的 `SpeechProviderId`，原内置 `TtsProvider` 配置不变。接管期间 `capabilities().engine` 提供同一状态，`provider`、`formats` 及音频结果反映实际引擎。

Web 客户端通过同源 `GET /plugins/xiaomi-mimo-tts/engine-state` 读取状态，通过 `GET /plugins/xiaomi-mimo-tts/engine-events` 订阅初始及后续状态。默认 SSE 的状态事件包含完整状态 JSON。使用 `GET /plugins/xiaomi-mimo-tts/engine-events?changes=1` 时，状态事件只包含 `revision`，版本变化后再请求 `/engine-state`。密钥状态通过独立的命名事件推送。沿用宿主 Web 访问控制，无需管理令牌；跨域请求拒绝，无 CORS。独立管理客户端继续使用带令牌的 `/capabilities`。

浏览器合成请求携带 `engineRevision`。版本过期返回 `speech-engine-changed`，禁止把旧任务转交给新引擎。浏览器状态断线时停止当前播放并暂停新的默认合成；重连读取新状态，不重播旧回复。宿主 `streamPcm(request, consume)` 提供外部 PCM 消费接口；Web 路由将其包装为原有 SSE 音频结构，外部首版不扩展豆包双工协议。

注销、配置变化和主插件卸载都会取消受影响的任务。已开始播放的音频或结果不明的渠道发送不会自动重试；本地回退仍遵循本插件原有策略。

新增错误码包括 `external-provider-invalid`、`external-provider-conflict`、`external-provider-unavailable`、`external-provider-not-ready`、`external-option-unsupported`、`external-synthesis-failed`、`audio-format-unsupported`、`speech-engine-changed`。

### 外部模型目录与选择持久化

接口保持 `apiVersion: 1`，以下字段和方法为可选扩展；只提供音频的旧适配器无需修改。

```ts
interface ExternalSpeechSelection {
  model: string
  voice: string
  speechInstruction?: string
}

interface ExternalSpeechModel {
  id: string
  name: string
  voices: { id: string; name: string }[]
  streaming?: boolean
  speechInstruction?: boolean
  instructions?: { id: string; name: string }[]
  audioTags?: { value: string; name: string }[]
}

// 可选添加到 getSnapshot() 返回值
const catalog = {
  configurationId: 'senseaudio-profile',
  models: [{
    id: 'sensenova-tts-2.0', name: 'SenseNova TTS 2.0', streaming: true,
    voices: [{ id: 'female_0033_b', name: 'female_0033_b' }],
    audioTags: [{ value: '<break time=500>', name: 'Pause 500 ms' }],
  }],
  selection: { model: 'sensenova-tts-2.0', voice: 'female_0033_b' },
  managementPath: '/plugins/speech-provider-adapter',
  managementBundle: 'dsh-speech-provider-adapter',
}

// 可选添加到 ExternalSpeechProvider；成功持久化后通知 subscribe() 监听者
async function configure(selection: ExternalSpeechSelection, { signal }: { signal: AbortSignal }): Promise<void> {
  await saveInAdapter(selection, signal)
  notifySubscribers()
}
```

目录由适配器提供，本插件不直接访问上游目录。`models` 最多 200 项，每个模型音色最多 2000 项；ID、显示名最多 200 字符，不能重复。`selection` 必须指向目录中存在的模型、音色。`configurationId` 标识当前服务商配置；在 服务商适配器 切换服务商时更换该值，防止 音色工坊 把另一套配置的草稿写入当前服务商。`managementBundle` 为已安装插件的 npm 包名，音色工坊通过 DSH 内部插件导航打开其设置，不新建标签页；未声明该字段的插件仍可提供 `managementPath`。`managementPath` 只接受同源 `/plugins/` 路径，不得放入上游地址、查询参数或密钥。

音色工坊 从 `configure` 方法是否存在派生 `configurable`。有目录和配置能力时，复用原模型、音色及语音指令控件；插件设置页的变更先作为草稿，点击保存后调用 `configure`。适配器负责验证、持久化、更新快照并通知，失败必须抛出稳定错误。语音朗读设置页的外部模型和音色选择立即保存。内置配置和未保存内置草稿独立保留。音色工坊 和 服务商适配器 的配置分别保存，外部保存失败不会继续提交本次其他设置；若外部保存成功后本插件设置保存失败，已保存的外部选择会保留，可重试其余设置。

`speechInstruction: true` 表示支持指令；有 `instructions` 时只接受其中的值及空字符串，例如 MiniMax 的情绪。没有枚举时允许最长 4096 字符的自由文本。`audioTags` 是精确匹配的可插入标签：通用文本清理只保留当前模型声明的标签，不套用内置服务商标签规则。代码块中的标签仍被移除，本地回退移除外部标签。实际流式能力要求同时实现 `streamPcm` 且当前模型声明支持流式。

`synthesize` / `streamPcm` 请求可以收到经验证的可选 `model`、`voice`、`speechInstruction` 单次覆盖。适配器必须在调用开始时固定配置。省略时使用 服务商适配器 保存的选择，单次请求不得写回默认值。`capabilities().providers` 返回外部模型、音色目录、当前 ID 和能力；`engineState()` / SSE 同步目录与当前选择。

宿主插件可调用 `configureProvider({ provider, engineRevision, selection, signal? })`；`engineRevision` 必须为当前版本。主插件浏览器使用同源 `POST /plugins/xiaomi-mimo-tts/engine-selection`，JSON 为 `{ provider, engineRevision, selection }`，成功返回最新引擎状态。此浏览器端点要求同源 Origin 和 JSON Content-Type，沿用宿主访问控制，不使用开放接口令牌。旧版本返回 `speech-engine-changed`，不把草稿写入另一个引擎。新的稳定错误包括 `external-selection-invalid`、`external-configuration-busy`。

完整管理页与协议适配实现见独立插件“服务商适配器”（`dsh-speech-provider-adapter`）的 `usage.md`。

### 接收开关与服务商卡片切换

宿主配置 `acceptExternalProviders` 默认 `true`，对应「导播台 → 语音服务商 → 外部服务商」。保存为 `false` 后，已注册的外部适配器仍保留注册和配置，但不参与默认合成、显式外部请求、能力查询或浏览器引擎状态；正在运行的外部任务取消，恢复内置服务商。重新开启后直接使用现有注册，无需适配器重载。

多服务商适配器可在快照中添加 `configurations: { id: string; name: string }[]`，并用 `configurationId` 标识当前项。`engineState().external` 和 `capabilities().providers` 在选择内置服务商时仍暴露已接入的外部引擎和目录。录音棚角色可提供 `configurationId`，防止切换外部配置后误发到其他服务商。外部模型、音色、指令可通过音色工坊设置保存。

实现 `selectConfiguration` 且提供配置目录的适配器会显示 `configurationSwitchable: true`。宿主插件可调用 `configureProvider({ provider, engineRevision, configurationId, signal? })`，浏览器可通过同源 `POST /plugins/xiaomi-mimo-tts/engine-selection` 发送 `{ provider, engineRevision, configurationId }`。每次请求只能提供 `configurationId` 或 `selection` 其中一项。切换后响应包含新的引擎状态，旧版本请求返回 `speech-engine-changed`，未知配置 ID 返回 `external-selection-invalid`。适配器完成切换但快照与请求不符时返回 `external-configuration-failed`。

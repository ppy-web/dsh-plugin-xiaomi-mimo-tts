export const TTS_SETTINGS_NAMESPACE = 'xiaomi-mimo-tts'
export const TTS_VERSION = '5.10.1'
export const BREEZE_MAX_TEXT_LENGTH = 1000
export const TTS_ROUTE = '/plugins/xiaomi-mimo-tts/synthesize'
export const TTS_STREAM_ROUTE = '/plugins/xiaomi-mimo-tts/synthesize-stream'
export const TTS_DUPLEX_ROUTE = '/plugins/xiaomi-mimo-tts/synthesize-duplex'
export const TTS_CAPABILITIES_ROUTE = '/plugins/xiaomi-mimo-tts/capabilities'
export const TTS_EXPORT_ROUTE = '/plugins/xiaomi-mimo-tts/export-audio'
export const TTS_DOWNLOAD_ROUTE = '/plugins/xiaomi-mimo-tts/audio'
export const TTS_ENGINE_STATE_ROUTE = '/plugins/xiaomi-mimo-tts/engine-state'
export const TTS_ENGINE_SELECTION_ROUTE = '/plugins/xiaomi-mimo-tts/engine-selection'
export const TTS_ENGINE_EVENTS_ROUTE = '/plugins/xiaomi-mimo-tts/engine-events'
export const TTS_DESKTOP_WRITE_HEADER = 'x-dsh-speech-adapter'
export const DOUBAO_TTS_ENDPOINT = 'wss://openspeech.bytedance.com/api/v3/tts/bidirection'
export const DOUBAO_AGENT_PLAN_TTS_ENDPOINT = 'wss://openspeech.bytedance.com/api/v3/plan/tts/bidirection'
export const TTS_API_KEY_STATUS_ROUTE = '/plugins/xiaomi-mimo-tts/api-key-status'
export const TTS_MAINTENANCE_ROUTE = '/plugins/xiaomi-mimo-tts/maintenance'
export const TTS_MOSS_PROBE_ROUTE = '/plugins/xiaomi-mimo-tts/moss/probe'
export const TTS_MOSS_SYNTH_ROUTE = '/plugins/xiaomi-mimo-tts/moss/synthesize'
export const DEFAULT_MOSS_BASE_URL = 'http://127.0.0.1:18083'
export const TTS_QQ_MEMORY_ROUTE = '/plugins/xiaomi-mimo-tts/qq-memory'
export const TTS_QQ_MEME_PACKS_ROUTE = '/plugins/xiaomi-mimo-tts/qq-meme-packs'
export const TTS_QQ_STATUS_ROUTE = '/plugins/xiaomi-mimo-tts/qq-status'
export const TTS_MIMO_LOGO_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/mimo.svg'
export const TTS_TOGGLE_CHARACTER_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/toggle-characters.webp'
export const TTS_SOUND_EFFECTS_CHARACTER_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/sound-effects-toggle-characters.webp'
export const TTS_PROVIDER_CHARACTER_ASSET_ROUTES = {
  xiaomi: '/plugins/xiaomi-mimo-tts/provider-mimo.webp', doubao: '/plugins/xiaomi-mimo-tts/provider-doubao.webp', fish: '/plugins/xiaomi-mimo-tts/provider-fish.webp',
  breeze: '/plugins/xiaomi-mimo-tts/provider-breeze.webp',
} as const
export const TTS_EXTERNAL_PROVIDER_CHARACTER_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/provider-external-takeover.webp'
export const TTS_PROVIDER_LOGO_ASSET_ROUTES = {
  xiaomi: '/plugins/xiaomi-mimo-tts/provider-mimo-logo.png', doubao: '/plugins/xiaomi-mimo-tts/provider-doubao-logo.png', fish: '/plugins/xiaomi-mimo-tts/provider-fish-logo.png',
  breeze: '/plugins/xiaomi-mimo-tts/provider-breeze-logo.png',
} as const
export const TTS_MOSS_LOGO_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/provider-moss-logo.svg'
export const TTS_API_KEY_WHALE_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/api-key-whale.webp'
export const CALL_WHALE_ROUTE = '/plugins/xiaomi-mimo-tts/call-whale.webp'
export const CALL_LIVE2D_MODEL_ROUTE = '/plugins/xiaomi-mimo-tts/call-live2d-kujira.livliv'
export const CALL_LIVE2D_MODELS_ROUTE = '/plugins/xiaomi-mimo-tts/call-live2d-models'
export const CALL_LIVE2D_DIRECTORY_ROUTE = '/plugins/xiaomi-mimo-tts/call-live2d-directory'
export const CALL_EVENTS_ROUTE = '/plugins/xiaomi-mimo-tts/call-events'
export const CALL_CONTROL_ROUTE = '/plugins/xiaomi-mimo-tts/call-control'
export const CALL_API_ROUTE = '/plugins/xiaomi-mimo-tts/calls'
export const CALL_ASR_ROUTE = '/plugins/xiaomi-mimo-tts/call-transcribe'
export const CALL_PRESENCE_ROUTE = '/plugins/xiaomi-mimo-tts/call-presence'
export const CALL_PRESENCE_HEARTBEAT_MS = 10_000
export const CALL_MAX_SECONDS = 30
export const TTS_HISTORY_EMPTY_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/history-empty-whale.webp'
export const TTS_ARCHIVE_EMPTY_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/archive-empty-whale.webp'
export const TTS_STUDIO_EMPTY_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/studio-empty-whale.webp'
export const TTS_QQBOT_ICON_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/qqbot-icon.webp'
export const TTS_PASSPORT_ICON_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/passport-icon.webp'
export const TTS_WORKBENCH_ART = {
  song: ['/plugins/xiaomi-mimo-tts/whale-song.webp', '/plugins/xiaomi-mimo-tts/whale-song-night.webp'],
  coast: ['/plugins/xiaomi-mimo-tts/coast.webp', '/plugins/xiaomi-mimo-tts/coast-night.webp'],
  call: ['/plugins/xiaomi-mimo-tts/call-scene.webp', '/plugins/xiaomi-mimo-tts/call-scene-night.webp'],
} as const
export const TTS_UPDATE_CELEBRATION_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/update-celebration-whale.webp'
export const TTS_QQ_GROUP_ASSET_ROUTE = '/plugins/xiaomi-mimo-tts/qq-group.webp'
export const TTS_STUDIO_STATE_ROUTE = '/plugins/xiaomi-mimo-tts/studio/state'
export const TTS_STUDIO_EVENTS_ROUTE = '/plugins/xiaomi-mimo-tts/studio/events'
export const TTS_STUDIO_ROLES_ROUTE = '/plugins/xiaomi-mimo-tts/studio/roles'
export const TTS_STUDIO_SCRIPTS_ROUTE = '/plugins/xiaomi-mimo-tts/studio/scripts'
export const TTS_STUDIO_TASKS_ROUTE = '/plugins/xiaomi-mimo-tts/studio/tasks'
export const TTS_STUDIO_PREVIEW_ROUTE = '/plugins/xiaomi-mimo-tts/studio/preview'
export const TTS_STUDIO_AUDIO_ROUTE = '/plugins/xiaomi-mimo-tts/studio/audio'
export const MAX_STUDIO_REQUEST_BODY_BYTES = 2 * 1024 * 1024
export const TTS_OPEN_STUDIO_ROUTE = '/plugins/xiaomi-mimo-tts/open-studio'
export const TTS_OPEN_SYNTHESIZE_ROUTE = '/plugins/xiaomi-mimo-tts/open-synthesize'
export const TTS_ARCHIVE_LIST_ROUTE = '/plugins/xiaomi-mimo-tts/archive/list'
export const TTS_ARCHIVE_ENTRY_ROUTE = '/plugins/xiaomi-mimo-tts/archive/entry'
export const TTS_ARCHIVE_ENTRY_AUDIO_ROUTE = '/plugins/xiaomi-mimo-tts/archive/entry/audio'
export const TTS_ARCHIVE_ENTRY_PARTS_ROUTE = '/plugins/xiaomi-mimo-tts/archive/entry/parts'
export const TTS_ARCHIVE_ENTRY_FINALIZE_ROUTE = '/plugins/xiaomi-mimo-tts/archive/entry/finalize'
export const TTS_ARCHIVE_AUDIO_ROUTE = '/plugins/xiaomi-mimo-tts/archive/audio'
export const TTS_ARCHIVE_ALL_ROUTE = '/plugins/xiaomi-mimo-tts/archive/all'
export const TTS_ARCHIVE_STATS_ROUTE = '/plugins/xiaomi-mimo-tts/archive/stats'
export const ARCHIVE_MAX_ENTRIES = 300
export const ARCHIVE_MAX_BYTES = 512 * 1024 * 1024
export const ARCHIVE_MAX_ENTRY_BYTES = 64 * 1024 * 1024
export const ARCHIVE_MIN_FREE_DISK_BYTES = 512 * 1024 * 1024
export const ARCHIVE_RECORDING_TIMEOUT_MS = 10 * 60 * 1000
export const ARCHIVE_MAX_TEXT_LENGTH = 20000
export const ARCHIVE_STREAM_MAX_PCM_BYTES = 32 * 1024 * 1024 - 44
export const STUDIO_DIRECTOR_COMMAND_NAME = 'director'
export const STUDIO_DIRECTOR_SLASH_COMMAND = `/${STUDIO_DIRECTOR_COMMAND_NAME}`
export const TTS_QQ_GROUP_NUMBER = '1104616387'
export const TOKEN_PLAN_TTS_BASE_URL = 'https://token-plan-cn.xiaomimimo.com/v1'
export const DEFAULT_MAX_MP3_AUDIO_BYTES = 32 * 1024 * 1024
export const DEFAULT_MAX_WAV_AUDIO_BYTES = 128 * 1024 * 1024
export const DEFAULT_MAX_PAUSED_PCM_BYTES = 32 * 1024 * 1024
export const TTS_AUDIO_RESPONSE_JSON_OVERHEAD_BYTES = 1024 * 1024
export const DEFAULT_TTS_SEGMENT_CHARACTERS = 160
export const MAX_TTS_SEGMENT_CHARACTERS = 240
export const MIN_TTS_SEGMENT_CHARACTERS = 50
export const MIN_TTS_STREAM_CHARACTERS = 20
export const TTS_API_KEY_STATUS_EVENT = 'api-key-status'

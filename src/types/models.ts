import { VoiceCatalog, XiaomiBuiltinVoice, XiaomiDesignVoice } from './voice-catalog.js'
export const TTS_VOICES = ['冰糖', '茉莉', '苏打', '白桦', 'Mia', 'Chloe', 'Milo', 'Dean'] as const
export const XIAOMI_VOICE_CATALOG = new VoiceCatalog('xiaomi', [
  new XiaomiBuiltinVoice({ id: 'bingtang', value: '冰糖', name: '冰糖', gender: 'female', ageGroup: 'teen', language: 'zh', description: '活泼清甜的元气少女声' }),
  new XiaomiBuiltinVoice({ id: 'mia', value: 'Mia', name: 'Mia', gender: 'female', ageGroup: 'teen', language: 'en', description: 'Lively and bright young female voice' }),
  new XiaomiBuiltinVoice({ id: 'moli', value: '茉莉', name: '茉莉', gender: 'female', ageGroup: 'adult', language: 'zh', description: '温婉从容的知性女声' }),
  new XiaomiBuiltinVoice({ id: 'chloe', value: 'Chloe', name: 'Chloe', gender: 'female', ageGroup: 'adult', language: 'en', description: 'Witty, poised and graceful female voice' }),
  new XiaomiBuiltinVoice({ id: 'suda', value: '苏打', name: '苏打', gender: 'male', ageGroup: 'teen', language: 'zh', description: '清爽明快的阳光少年声' }),
  new XiaomiBuiltinVoice({ id: 'milo', value: 'Milo', name: 'Milo', gender: 'male', ageGroup: 'teen', language: 'en', description: 'Sunny and energetic young male voice' }),
  new XiaomiBuiltinVoice({ id: 'baihua', value: '白桦', name: '白桦', gender: 'male', ageGroup: 'adult', language: 'zh', description: '沉稳柔和的成熟男声' }),
  new XiaomiBuiltinVoice({ id: 'dean', value: 'Dean', name: 'Dean', gender: 'male', ageGroup: 'adult', language: 'en', description: 'Steady, warm and gentle male voice' }),
])
export const TTS_VOICE_PRESETS = XIAOMI_VOICE_CATALOG.items
export const TTS_MODELS = ['mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign', 'browser-local-fallback'] as const
export type TtsModel = typeof TTS_MODELS[number]
export const TTS_LOCAL_SPEECH_MODES = ['auto', 'local-first', 'disabled'] as const
export type TtsLocalSpeechMode = typeof TTS_LOCAL_SPEECH_MODES[number]
export const TTS_LOCAL_VOICE_ENGINES = ['browser', 'moss'] as const
export type TtsLocalVoiceEngine = typeof TTS_LOCAL_VOICE_ENGINES[number]
export const XIAOMI_DESIGN_VOICE_CATALOG = new VoiceCatalog('xiaomi-design', [
  new XiaomiDesignVoice({
    id: 'energetic-girl', name: '鲸鱼娘', gender: 'female', ageGroup: 'teen', language: 'zh', description: '清甜灵动，带点慵懒俏皮的少女声',
    prompt:
      'A bright, youthful female voice around 16–20. Sweet, soft and slightly nasal, with a lazy yet cheerful energy—like someone who just woke up but is already happily active. Sentence endings often lift playfully. Sounds a bit tsundere on the surface, but warm, affectionate and mildly possessive underneath. Normally light and lively; turns earnest yet soft when serious.Speaks fairly quickly with natural pauses. Occasionally draws out a word when being stubborn, always with happy, playful energy.',
  }),
  new XiaomiDesignVoice({ id: 'liang-wenfeng', name: '梁文峰', gender: 'male', ageGroup: 'middle', language: 'zh', description: '温和克制、带书卷气的理性中低音', prompt: '成年男性 35–40 岁,普通话,温和克制的中低音,声线清晰自然,声音偏亮不沉闷,略带书卷气和理工感,语速中等偏慢,停顿审慎,表达理性简洁,情绪稳定,不夸张。' }),
  new XiaomiDesignVoice({ id: 'asmr-whisper', name: '沈听澜', gender: 'female', ageGroup: 'teen', language: 'zh', description: '细腻轻柔、带微弱气息的 ASMR 低语', prompt: '女性18-20岁,轻柔耳语带微弱气息,普通话,声线细腻清晰,私密温柔感,安静平和带轻柔低语,语速缓慢音量很轻,私密低语场景。' }),
  new XiaomiDesignVoice({ id: 'young-man', name: '江予辰', gender: 'male', ageGroup: 'teen', language: 'zh', description: '清亮干净、充满朝气的阳光少年声', prompt: '男性青年16-22岁,清亮干净的中高音带少年感,普通话标准无口音,轻快明亮的活力声线,气息轻盈吐字利索,语速偏快语调自然上扬,情绪积极阳光带朝气,广告旁白或轻松解说场景。' }),
  new XiaomiDesignVoice({ id: 'gentle-girlfriend', name: '张子苜', gender: 'female', ageGroup: 'teen', language: 'zh', description: '柔软细腻、温柔亲密的邻家陪伴声', prompt: '年轻女性16-22岁,声线柔软细腻,低饱和带微微暖意,标准普通话,温柔亲密的邻家风格,语速偏慢,语调轻柔连贯,气息自然流畅,安静私密陪伴场景。' }),
  new XiaomiDesignVoice({ id: 'tech-explainer', name: '周砚川', gender: 'male', ageGroup: 'adult', language: 'zh', description: '清晰利落、理性干练的科技解说男声', prompt: '成年男性25-35岁,清晰利落中音、干净偏冷,标准普通话,精准干练的都市精英感,语速中等偏快、语调平稳,理性简洁、逻辑感强,现代资讯播报或商业讲解场景。' }),
  new XiaomiDesignVoice({ id: 'girl-next-door', name: '陈念安', gender: 'female', ageGroup: 'young', language: 'zh', description: '柔润清甜、轻松亲近的邻家甜声', prompt: '年轻女性20-25岁,柔润清甜带撒娇感,普通话,清澈明亮的少女音,轻松温柔的亲近感,轻松平缓带温柔,中等偏快语速中等音量,生活分享场景。' }),
  new XiaomiDesignVoice({ id: 'documentary-narrator', name: '陆远山', gender: 'male', ageGroup: 'middle', language: 'zh', description: '低沉醇厚、沉稳可靠的纪录片旁白', prompt: '男性40-50岁,低沉醇厚有胸腔共鸣,普通话,稳重可靠的叙事者风格,语速中等偏慢,语调沉稳克制带叙事纵深感,气息舒展停顿有留白,纪录片旁白或深度访谈场景。' }),
  new XiaomiDesignVoice({ id: 'news-anchor', name: '顾知微', gender: 'female', ageGroup: 'middle', language: 'zh', description: '端庄知性、克制权威的新闻播报女声', prompt: '专业新闻播音女主持,成年女性30-40岁,普通话标准无口音,声线中低音区饱满清晰,端庄知性沉稳,语气克制权威,语速从容均匀,音量适中稳定,新闻播报与专题解说场景。' }),
  new XiaomiDesignVoice({ id: 'suspense-narrator', name: '裴沉舟', gender: 'male', ageGroup: 'middle', language: 'zh', description: '低沉磁性、冷静克制的悬疑旁白', prompt: '男性中年30-40岁,低沉沉稳带神秘磁性,普通话,压抑克制的叙事风格,语速缓慢均匀,语调低沉平稳,情绪冷静悬疑,旁白解说场景。' }),
])
export const TTS_VOICE_DESIGN_PRESETS = XIAOMI_DESIGN_VOICE_CATALOG.items
export const TTS_FORMATS = ['pcm', 'mp3', 'wav'] as const
export type TtsFormat = typeof TTS_FORMATS[number]
export const TTS_VOICE_DESIGN_PLAYBACK_MODES = ['complete', 'segmented', 'first-segment'] as const
export type TtsVoiceDesignPlaybackMode = typeof TTS_VOICE_DESIGN_PLAYBACK_MODES[number]
export const TTS_READ_SCOPES = ['smart', 'full', 'concise'] as const
export type TtsReadScope = typeof TTS_READ_SCOPES[number]
export type TtsEffectiveReadScope = 'full' | 'first-segment' | 'concise'

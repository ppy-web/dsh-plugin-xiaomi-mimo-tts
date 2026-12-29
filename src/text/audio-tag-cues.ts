// Playback, captions and streaming sentence detection recognize these cues synchronously.
// The picker adds localized categories and insertion rules only when it opens.

export const XIAOMI_CUES = {
  emotion: {
    english: ['happy', 'sad', 'angry', 'afraid', 'surprised', 'excited', 'aggrieved', 'calm', 'indifferent'],
    tags: ['开心', '悲伤', '愤怒', '恐惧', '惊讶', '兴奋', '委屈', '平静', '冷漠'],
  },
  mixed: {
    english: ['wistful', 'relieved', 'helpless', 'guilty', 'at peace', 'jealous', 'weary', 'uneasy', 'moved'],
    tags: ['怅然', '欣慰', '无奈', '愧疚', '释然', '嫉妒', '厌倦', '忐忑', '动情'],
  },
  delivery: {
    english: ['gentle', 'aloof', 'lively', 'serious', 'lazy', 'playful', 'deep', 'brisk', 'sharp'],
    tags: ['温柔', '高冷', '活泼', '严肃', '慵懒', '俏皮', '深沉', '干练', '凌厉'],
  },
  texture: {
    english: ['magnetic voice', 'rich voice', 'clear voice', 'ethereal voice', 'young voice', 'aged voice', 'sweet voice', 'hoarse voice', 'mellow voice'],
    tags: ['磁性', '醇厚', '清亮', '空灵', '稚嫩', '苍老', '甜美', '沙哑', '醇雅'],
  },
  voice: {
    english: ['cutesy voice', 'mature female voice', 'young boy voice', 'middle-aged male voice', 'Taiwanese accent'],
    tags: ['夹子音', '御姐音', '正太音', '大叔音', '台湾腔'],
  },
  dialect: {
    english: ['Northeastern Chinese dialect', 'Sichuan dialect', 'Henan dialect', 'Cantonese', 'Sun Wukong', 'Lin Daiyu'],
    tags: ['东北话', '四川话', '河南话', '粤语', '孙悟空', '林黛玉'],
  },
  singing: {
    english: ['sing', 'singing'],
    tags: ['唱歌', 'sing', 'singing'],
  },
  rhythm: {
    english: ['inhale', 'deep breath', 'sigh', 'long sigh', 'heavy breathing', 'hold breath'],
    tags: ['吸气', '深呼吸', '叹气', '长叹一口气', '喘息', '屏息'],
  },
  state: {
    english: ['nervous', 'scared', 'excited', 'exhausted', 'aggrieved', 'coy', 'guilty', 'shocked', 'impatient'],
    tags: ['紧张', '害怕', '激动', '疲惫', '委屈', '撒娇', '心虚', '震惊', '不耐烦'],
  },
  expression: {
    english: ['trembling', 'shaky voice', 'pitch shift', 'voice break', 'nasal voice', 'breathy voice', 'hoarse voice'],
    tags: ['颤抖', '声音颤抖', '变调', '破音', '鼻音', '气声', '沙哑'],
  },
  laughter: {
    english: ['laugh', 'chuckle', 'laugh loudly', 'scoff', 'sob', 'whimper', 'choked up', 'cry loudly'],
    tags: ['笑', '轻笑', '大笑', '冷笑', '抽泣', '呜咽', '哽咽', '嚎啕大哭'],
  },
} as const

// The bidirectional Seed TTS 3.0 endpoint accepts a smaller set than HTTP fidelity mode.
// https://docs.volcengine.com/docs/doubao-voice/audio-emotion-tag-inline-best-practices?lang=zh
export const DOUBAO_CUES = {
  emotion: {
    tags: ['[开心]', '[兴奋]', '[伤心]', '[生气]', '[紧张]', '[害怕]', '[惊慌]', '[惊讶]', '[厌恶]', '[急切]', '[懊恼]', '[讽刺]', '[结巴]', '[耳语]', '[大喊]', '[嘟囔]', '[疲惫]', '[哭着说]', '[声音发抖]'],
    english: ['[happy]', '[excited]', '[sad]', '[angry]', '[nervous]', '[fearful]', '[panicked]', '[surprised]', '[disgusted]', '[desperate]', '[frustrated]', '[sarcastic]', '[stammering]', '[whispering]', '[shouting]', '[muttering]', '[tired]', '[crying]', '[trembling]'],
  },
  sounds: {
    tags: ['[笑声]', '[轻笑]', '[咯咯笑]', '[抽泣]', '[嗤笑]', '[深吸气]', '[倒吸气]', '[急呼气]', '[叹气]', '[急喘]', '[喘鸣声]', '[清嗓子]', '[咳嗽声]', '[痛哼]', '[吸鼻子]', '[喷嚏声]', '[打哈欠]'],
    english: ['[laughs]', '[chuckles]', '[giggles]', '[sobs]', '[scoffs]', '[inhales deeply]', '[gasps]', '[exhales sharply]', '[sighs]', '[pants]', '[wheezing]', '[clears throat]', '[coughs]', '[groans]', '[sniffs]', '[sneezes]', '[yawns]'],
  },
} as const

// Fish S2 and S3 use English cues even for non-English speech.
// https://docs.fish.audio/developer-guide/core-features/emotions
export const FISH_CUES = {
  emotion: {
    tags: ['[happy]', '[sad]', '[angry]', '[excited]', '[calm]', '[nervous]', '[confident]', '[surprised]', '[satisfied]', '[delighted]', '[scared]', '[worried]', '[upset]', '[frustrated]', '[depressed]', '[empathetic]', '[embarrassed]', '[disgusted]', '[moved]', '[proud]', '[relaxed]', '[grateful]', '[curious]', '[sarcastic]'],
  },
  expression: {
    tags: ['[disdainful]', '[unhappy]', '[anxious]', '[hysterical]', '[indifferent]', '[uncertain]', '[doubtful]', '[confused]', '[disappointed]', '[regretful]', '[guilty]', '[ashamed]', '[jealous]', '[envious]', '[hopeful]', '[optimistic]', '[pessimistic]', '[nostalgic]', '[lonely]', '[bored]', '[contemptuous]', '[sympathetic]', '[compassionate]', '[determined]', '[resigned]'],
  },
  tone: {
    tags: ['[in a hurry tone]', '[shouting]', '[screaming]', '[whispering]', '[soft tone]', '[emphasis]'],
  },
  sounds: {
    tags: ['[laughing]', '[chuckling]', '[sobbing]', '[crying loudly]', '[sighing]', '[groaning]', '[panting]', '[gasping]', '[yawning]', '[snoring]', '[clear throat]'],
  },
} as const

// Canonical event names for the four languages in the built-in catalog.
// https://docs.breezeblue.ai/guides/audio-tags
export const BREEZE_CUES = {
  laughter: {
    zh: ['[笑]', '[轻笑]', '[咯咯笑]'],
    en: ['(laughs)', '(chuckles)', '(giggles)'],
    ja: ['[笑い]', '[含み笑い]', '[くすくす笑い]'],
    ko: ['[웃음]', '[가벼운 웃음]', '[킥킥거림]'],
  },
  crying: {
    zh: ['[哭声]', '[抽泣]', '[呜咽]', '[呻吟]', '[哀号]'],
    en: ['(crying)', '(sobs)', '(whimpers)', '(groans)', '(moans)'],
    ja: ['[泣く]', '[むせび泣き]', '[すすり泣く]', '[うなる]', '[うめく]'],
    ko: ['[울음]', '[흐느낌]', '[울먹임]', '[신음]', '[앓는 소리]'],
  },
  breath: {
    zh: ['[叹气]', '[惊呼]', '[吸气]', '[呼气]', '[喘息]'],
    en: ['(sighs)', '(gasps)', '(inhales)', '(exhales)', '(breathing heavily)'],
    ja: ['[ため息]', '[息をのむ]', '[息を吸う]', '[息を吐く]', '[荒い息遣い]'],
    ko: ['[한숨]', '[헉]', '[들숨]', '[날숨]', '[거친 숨소리]'],
  },
  delivery: {
    zh: ['[耳语]', '[喊叫]', '[惨叫]', '[唱歌]', '[哼歌]', '[结巴]', '[停顿]'],
    en: ['(whispers)', '(shouts)', '(screams)', '(singing)', '(humming)', '(stutters)', '(pause)'],
    ja: ['[ささやき]', '[叫ぶ]', '[悲鳴]', '[歌う]', '[鼻歌]', '[どもる]', '[間]'],
    ko: ['[속삭임]', '[외침]', '[비명]', '[노래]', '[콧노래]', '[말더듬]', '[일시 정지]'],
  },
  throat: {
    zh: ['[清嗓]', '[咳嗽]', '[吸鼻子]'],
    en: ['(clears throat)', '(coughs)', '(sniffs)'],
    ja: ['[咳払い]', '[咳]', '[鼻をすする]'],
    ko: ['[헛기침]', '[기침]', '[훌쩍임]'],
  },
  mouth: {
    zh: ['[咂嘴]', '[啧嘴]'],
    en: ['(smacks lips)', '(clicks tongue)'],
    ja: ['[唇を鳴らす]', '[舌打ち]'],
    ko: ['[입맛 다심]', '[혀 차는 소리]'],
  },
  reflex: {
    zh: ['[打哈欠]', '[打喷嚏]', '[打嗝]', '[打饱嗝]', '[吞咽]', '[干呕]'],
    en: ['(yawns)', '(sneezes)', '(hiccups)', '(burps)', '(gulps)', '(gags)'],
    ja: ['[あくび]', '[くしゃみ]', '[しゃっくり]', '[げっぷ]', '[ごくりと飲む]', '[えづく]'],
    ko: ['[하품]', '[재채기]', '[딸꾹질]', '[트림]', '[침 삼킴]', '[구역질]'],
  },
  reaction: {
    zh: ['[闷哼]', '[冷笑]', '[哼鼻子]'],
    en: ['(grunts)', '(scoffs)', '(snorts)'],
    ja: ['[力む声]', '[鼻で笑う]', '[鼻を鳴らす]'],
    ko: ['[끙]', '[비웃음]', '[코웃음]'],
  },
} as const

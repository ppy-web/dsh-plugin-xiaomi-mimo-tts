import { DoubaoBuiltinVoice, VoiceCatalog } from './types/voice-catalog.js'
import type { DoubaoVoiceScene, VoiceAgeGroup } from './types/voice-catalog.js'

export const DOUBAO_VOICE_CATALOG_SOURCE = 'https://docs.volcengine.com/docs/DoubaoVoice/Tonelist-1?lang=zh'
export const DOUBAO_VOICE_CATALOG_CHECKED = '2026-10-19'

type DoubaoVoiceSpec = readonly [
  name: string,
  value: string,
  scene: DoubaoVoiceScene,
  ageGroup: VoiceAgeGroup | undefined,
  description: string,
]

const DOUBAO_SPECS: readonly DoubaoVoiceSpec[] = [
  ['Vivi 2.0', 'zh_female_vv_uranus_bigtts', '通用', 'young', '自然亲切的日常对话女声'],
  ['知性灿灿 2.0', 'zh_female_cancan_uranus_bigtts', '角色', 'adult', '温婉明晰的知性女声'],
  ['撒娇学妹 2.0', 'zh_female_sajiaoxuemei_uranus_bigtts', '角色', 'teen', '甜美软糯的撒娇学妹声'],
  ['爽快思思 2.0', 'zh_female_shuangkuaisisi_uranus_bigtts', '通用', 'young', '利落直爽的轻快女声'],
  ['少年梓辛 2.0', 'zh_male_shaonianzixin_uranus_bigtts', '通用', 'teen', '清亮干净的活力少年声'],
  ['猴哥 2.0', 'zh_male_sunwukong_uranus_bigtts', '配音', 'adult', '机敏豪爽的经典大圣配音'],
  ['黑猫侦探社咪仔 2.0', 'zh_female_mizai_uranus_bigtts', '配音', 'teen', '俏皮灵动的萌系角色配音'],
  ['儒雅逸辰 2.0', 'zh_male_ruyayichen_uranus_bigtts', '配音', 'adult', '温润儒雅的绅士男声'],
  ['TVB女声 2.0', 'zh_female_tvbnv_uranus_bigtts', '通用', 'adult', '经典港剧腔调的配音女声'],
  ['四郎 2.0', 'zh_male_silang_uranus_bigtts', '角色', 'middle', '深沉威严的古装帝王声'],
  ['熊二 2.0', 'zh_male_xionger_uranus_bigtts', '角色', 'young', '憨厚逗趣的动画角色声'],
  ['樱桃丸子 2.0', 'zh_female_yingtaowanzi_uranus_bigtts', '角色', 'child', '天真可爱的元气童声'],
  ['高冷御姐 2.0', 'zh_female_gaolengyujie_uranus_bigtts', '通用', 'adult', '冷艳从容的成熟御姐声'],
  ['傲娇霸总 2.0', 'zh_male_aojiaobazong_uranus_bigtts', '通用', 'adult', '低沉自信的霸气男声'],
  ['悬疑解说 2.0', 'zh_male_xuanyijieshuo_uranus_bigtts', '阅读', 'middle', '压低语调、渲染氛围的悬疑旁白'],
  ['小何 2.0', 'zh_female_xiaohe_uranus_bigtts', '通用', 'young', '温和流畅的通用女声'],
  ['云舟 2.0', 'zh_male_m191_uranus_bigtts', '通用', 'adult', '沉稳大气的通用男声'],
  ['小天 2.0', 'zh_male_taocheng_uranus_bigtts', '通用', 'young', '清爽自然的青年男声'],
  ['清澈梓梓 2.0', 'zh_female_qingchezizi_uranus_bigtts', '通用', 'young', '清亮通透的治愈女声'],
  ['女雷神 2.0', 'zh_female_nvleishen_uranus_bigtts', '角色', 'adult', '飒爽铿锵的英气女声'],
  ['直率英子 2.0', 'zh_female_zhishuaiyingzi_uranus_bigtts', '角色', 'young', '坦率泼辣的直爽女声'],
  ['谄媚女声 2.0', 'zh_female_chanmeinv_uranus_bigtts', '通用', 'young', '圆滑讨喜的戏剧化女声'],
  ['玲玲姐姐 2.0', 'zh_female_lingling_uranus_bigtts', '角色', 'young', '温柔耐心的亲和姐姐声'],
  ['娇喘女声 2.0', 'zh_female_jiaochuannv_uranus_bigtts', '通用', 'young', '轻柔带气息的娇媚女声'],
  ['鲁班七号 2.0', 'zh_male_lubanqihao_uranus_bigtts', '角色', 'child', '搞怪电音感的活泼小角色声'],
  ['春日部姐姐 2.0', 'zh_female_chunribu_uranus_bigtts', '角色', 'young', '轻松逗趣的动画姐姐声'],
  ['温柔妈妈 2.0', 'zh_female_wenroumama_uranus_bigtts', '通用', 'middle', '慈爱柔和的温暖女声'],
  ['霸气青叔 2.0', 'zh_male_baqiqingshu_uranus_bigtts', '阅读', 'middle', '浑厚有磁性的青叔朗读声'],
  ['深夜播客 2.0', 'zh_male_shenyeboke_uranus_bigtts', '通用', 'adult', '舒缓松弛的深夜电台男声'],
  ['儿童绘本 2.0', 'zh_female_xiaoxue_uranus_bigtts', '阅读', 'young', '生动温柔的绘本讲读女声'],
]

export const DOUBAO_VOICE_CATALOG = new VoiceCatalog(
  'doubao',
  DOUBAO_SPECS.map(([name, value, scene, ageGroup, description]) => new DoubaoBuiltinVoice({
    name,
    value,
    scene,
    gender: value.includes('_male_') ? 'male' : 'female',
    ageGroup,
    language: 'zh',
    description,
  })),
)

export const DOUBAO_VOICE_PRESETS = DOUBAO_VOICE_CATALOG.items

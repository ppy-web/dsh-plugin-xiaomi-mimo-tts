import { DOUBAO_V3_MODEL } from './types/providers.js'
import { DoubaoBuiltinVoice, VoiceCatalog } from './types/voice-catalog.js'
import type { DoubaoVoiceScene, VoiceAgeGroup } from './types/voice-catalog.js'

export const DOUBAO_VOICE_CATALOG_SOURCE = 'https://docs.volcengine.com/docs/doubao-voice/tone-list-3?lang=zh'
export const DOUBAO_VOICE_CATALOG_CHECKED = '2026-12-19'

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

export const DOUBAO_V3_VOICE_CATALOG_SOURCE = 'https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh'
export const DOUBAO_V3_VOICE_CATALOG_CHECKED = '2026-12-19'

// Each ID appears once. Merge the official special tags from repeated entries.
const V3_SPECS: readonly [name: string, value: string, scene: DoubaoVoiceScene, accent?: string | undefined, description?: string][] = [
  ['团子 3.0', 'multi_female_tuanzi_v3_uranus_bigtts', '通用'],
  ['小天 3.0', 'multi_male_taocheng_v3_uranus_bigtts', '通用'],
  ['云舟 3.0', 'multi_male_m191_v3_uranus_bigtts', '通用'],
  ['知性女声 3.0', 'multi_female_zhixingnv_v3_uranus_bigtts', '通用'],
  ['心灵鸡汤 3.0', 'multi_female_xinlingjitang_v3_uranus_bigtts', '通用'],
  ['Jamie 3.0', 'multi_male_jamie_v3_uranus_bigtts', '通用', 'US', '教学'],
  ['温柔小雅 3.0', 'multi_female_wenrouxiaoya_v3_uranus_bigtts', '通用'],
  ['悠悠君子 3.0', 'multi_male_youyoujunzi_v3_uranus_bigtts', '通用', undefined, '豆包同款'],
  ['温柔淑女 3.0', 'multi_female_wenroushunv_v3_uranus_bigtts', '通用', undefined, '番茄小说同款、豆包同款、剪映同款'],
  ['阳光青年 3.0', 'multi_male_yangguangqingnian_v3_uranus_bigtts', '通用'],
  ['暖阳女声 3.0', 'multi_female_kefunvsheng_v3_uranus_bigtts', '客服'],
  ['活力小满 3.0', 'multi_female_huoliyingxiao_nv_v3_uranus_bigtts', '客服'],
  ['外呼凌凌 3.0', 'multi_female_wenroucuishou_lingling_v3_uranus_bigtts', '客服'],
  ['客服婉君 3.0', 'multi_female_jietingkefu_wanjun_v3_uranus_bigtts', '客服'],
  ['营销小楠 3.0', 'multi_female_yingxiaokefu_xiaonan_v3_uranus_bigtts', '客服'],
  ['Sarah 3.0', 'multi_female_sarah_v3_uranus_bigtts', '客服', 'US'],
  ['Megan 3.0', 'multi_female_wenrouzhishijieshuonv_v3_uranus_bigtts', '客服', 'US'],
  ['Scarlet 3.0', 'multi_female_scarlet_p1_v3_uranus_bigtts', '客服', 'US'],
  ['Ivy 3.0', 'multi_female_lana_del_rey_parky_s_p1_v3_uranus_bigtts', '客服', 'US'],
  ['Jenny 3.0', 'multi_female_jenny_v3_uranus_bigtts', '客服', 'US'],
  ['Tina老师 3.0', 'multi_female_yingyujiaoxue_v3_uranus_bigtts', '教学'],
  ['Zendaya 3.0', 'multi_female_zendaya_p1_v3_uranus_bigtts', '教学', 'US'],
  ['Sunny 3.0', 'multi_female_myra_cmb_v3_uranus_bigtts', '教学', 'US'],
  ['Myra 3.0', 'multi_female_myra_v3_uranus_bigtts', '教学', 'US'],
  ['Michael_Kevin 3.0', 'multi_male_michael_kevin_v3_uranus_bigtts', '教学', 'US'],
  ['Hank 3.0', 'multi_male_michael_v3_uranus_bigtts', '教学', 'US'],
  ['Mel 3.0', 'multi_female_mel_v3_uranus_bigtts', '教学', 'US'],
  ['Kevin 3.0', 'multi_male_kevin_v3_uranus_bigtts', '教学', 'US'],
  ['Josiah 3.0', 'multi_male_josh_coery_v3_uranus_bigtts', '教学', 'US'],
  ['儿童绘本 3.0', 'multi_female_xiaoxue_v3_uranus_bigtts', '阅读'],
  ['悬疑解说 3.0', 'multi_male_xuanyijieshuo_v3_uranus_bigtts', '阅读', undefined, '抖音同款、豆包同款、剪映同款'],
  ['少儿故事 3.0', 'multi_female_shaoergushi_v3_uranus_bigtts', '阅读'],
  ['深夜播客 3.0', 'multi_male_shenyeboke_v3_uranus_bigtts', '阅读', undefined, '剪映同款'],
  ['擎苍 3.0', 'multi_male_qingcang_v3_uranus_bigtts', '阅读', undefined, '番茄小说同款、豆包同款、抖音同款、剪映同款'],
  ['Levi 3.0', 'multi_male_m208_v3_uranus_bigtts', '阅读', 'US'],
  ['Peter 3.0', 'multi_male_audiobooknick_v3_uranus_bigtts', '阅读', 'US'],
  ['Owen 3.0', 'multi_male_mpho_v3_uranus_bigtts', '阅读', 'US'],
  ['Tobias 3.0', 'multi_male_benukaudiobook_v3_uranus_bigtts', '阅读', 'UK'],
  ['Marcus 3.0', 'multi_male_marcus_v3_uranus_bigtts', '阅读', 'US'],
  ['TVB女声 3.0', 'multi_female_tvbnv_v3_uranus_bigtts', '配音', undefined, '抖音同款、剪映同款、豆包同款'],
  ['译制片男 3.0', 'multi_male_yizhipiannan_v3_uranus_bigtts', '配音', undefined, '抖音同款、剪映同款、豆包同款'],
  ['俏皮女声 3.0', 'multi_female_qiaopinv_v3_uranus_bigtts', '配音'],
  ['猴哥 3.0', 'multi_male_sunwukong_v3_uranus_bigtts', '配音', undefined, '抖音同款'],
  ['佩奇猪 3.0', 'multi_female_peiqi_v3_uranus_bigtts', '配音', undefined, '抖音同款、豆包同款、剪映同款'],
  ['儒雅逸辰 3.0', 'multi_male_ruyayichen_v3_uranus_bigtts', '配音'],
  ['黑猫侦探社咪仔 3.0', 'multi_female_mizai_v3_uranus_bigtts', '配音', undefined, '抖音同款、剪映同款'],
  ['亮嗓萌仔 3.0', 'multi_male_liangsangmengzai_v3_uranus_bigtts', '配音'],
  ['流畅女声 3.0', 'multi_female_liuchangnv_v3_uranus_bigtts', '配音'],
  ['懒音绵宝 3.0', 'multi_male_lanyinmianbao_v3_uranus_bigtts', '配音'],
  ['春日部姐姐 3.0', 'multi_female_chunribu_v3_uranus_bigtts', '陪聊', undefined, '剪映同款'],
  ['小何 3.0', 'multi_female_xiaohe_taiwan_v3_uranus_bigtts', '陪聊'],
  ['开朗弟弟 3.0', 'multi_male_kailangdidi_v3_uranus_bigtts', '陪聊', undefined, '剪映同款、抖音同款'],
  ['Tim 3.0', 'multi_male_tim_v3_uranus_bigtts', '陪聊', 'US'],
  ['Stokie 3.0', 'multi_female_stokie_v3_uranus_bigtts', '陪聊', 'UK'],
  ['Lisa 3.0', 'multi_female_lisa_v3_uranus_bigtts', '陪聊', 'US'],
  ['Grace 3.0', 'multi_female_lisaamused_v3_uranus_bigtts', '陪聊', 'US'],
  ['Dacey 3.0', 'multi_female_dacey_v3_uranus_bigtts', '陪聊', 'US'],
  ['Mpho 3.0', 'multi_male_emompho_v3_uranus_bigtts', '陪聊', 'US'],
  ['Naomi 3.0', 'multi_female_emosarah_v3_uranus_bigtts', '陪聊', 'US'],
  ['长沙小湘 3.0', 'multi_female_changshadialectfemalevoicedb_1_v3_uranus_bigtts', '口音', '长沙话'],
  ['粤语小滨 3.0', 'multi_male_cantonesemalevoicedb_3_v3_uranus_bigtts', '口音', '香港粤语'],
  ['豫州小妮 3.0', 'multi_female_henandialectfemalevoicedb_1_v3_uranus_bigtts', '口音', '河南话'],
  ['安逸川妹 3.0', 'multi_female_sichuandialectfemalevoicedb_3_v3_uranus_bigtts', '口音', '四川话'],
  ['粤语小洁 3.0', 'multi_female_cantonesefemalevoicedb_4_v3_uranus_bigtts', '口音', '香港粤语'],
  ['Sharron 3.0', 'multi_female_sharron_v3_uranus_bigtts', '口音', 'US'],
  ['Rory 3.0', 'multi_male_motivational-coach_v3_uranus_bigtts', '口音', 'US'],
  ['Rachel 3.0', 'multi_female_rachel_p1_v3_uranus_bigtts', '口音', 'US'],
  ['Chip 3.0', 'multi_male_michael-mouse_v3_uranus_bigtts', '口音', 'US'],
  ['Joker 3.0', 'multi_male_joker_v3_uranus_bigtts', '口音', 'US'],
]

export const DOUBAO_V3_VOICE_CATALOG = new VoiceCatalog(
  'doubao',
  V3_SPECS.map(([name, value, scene, accent, description = '']) => new DoubaoBuiltinVoice({
    name, value, scene, resourceId: DOUBAO_V3_MODEL,
    gender: value.includes('_male_') ? 'male' : 'female',
    language: accent === 'US' || accent === 'UK' ? 'en' : 'zh',
    languageNote: accent,
    description,
  })),
)

export function doubaoVoicePresets(model: string): readonly DoubaoBuiltinVoice[] {
  return model === DOUBAO_V3_MODEL ? DOUBAO_V3_VOICE_CATALOG.items : model === 'seed-tts-2.0' ? DOUBAO_VOICE_PRESETS : []
}

export function doubaoVoiceMatchesModel(model: string, voice: string): boolean {
  const builtin = DOUBAO_V3_VOICE_CATALOG.findByValue(voice) ?? DOUBAO_VOICE_CATALOG.findByValue(voice)
  return !builtin || builtin.resourceId === model
}

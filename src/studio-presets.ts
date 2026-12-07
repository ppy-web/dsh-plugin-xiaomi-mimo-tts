import { STUDIO_DEFAULT_PAUSE_MS, createBuiltinStudioRoles } from './types/studio.js'
import type { StudioRole, StudioScript } from './types/studio.js'
import { FISH_TTS_MODELS, FISH_VOICE_PRESETS } from './types/providers.js'
import { battleThroughHeavens } from './studio-presets/battle-through-heavens.js'
export const STUDIO_BUILTIN_CATALOG_VERSION = 10
type PresetLine = readonly [roleId: string, text: string, pauseAfterMs?: number, speechInstruction?: string]
interface ScriptPreset { id: string; title: string; description: string; lines: readonly PresetLine[] }
const nightHost = 'builtin-night-host'
const podcastHost = 'builtin-podcast-host'
const narrator = 'builtin-narrator'
const moli = 'builtin-moli'
const chloe = 'builtin-chloe'
const dean = 'builtin-dean'
const biteOfChinaNarrator = 'builtin-bite-of-china'
const leatherHawker = 'builtin-leather-hawker'
const sharedVoiceDesignRoles = new Set([nightHost, narrator])
const removedBuiltinScriptIds = new Set(['builtin-script-daily-comedy', 'builtin-script-suspense'])
const removedBuiltinRoleIds = new Set([
  'builtin-bingtang', 'builtin-whale', 'builtin-suda', 'builtin-suspense',
  'builtin-empress', 'builtin-vivi', 'builtin-thinker', 'builtin-fish-soft',
])
const nightRadio: ScriptPreset = {
  id: 'builtin-script-night-radio', title: '深夜女声电台主播', description: '《零点以后的便利店》。沈听澜独白，聊深夜亮着灯的街角小店，和那些在凌晨各自赶路的陌生人。',
  lines: [
    [nightHost, '晚上好，欢迎回到深夜电台，我是沈听澜。窗外刚过零点，如果你还在加班、在赶路，或者只是还没睡意，可以先把耳机戴好，这一小段时间交给我。', 950],
    [nightHost, '今天下播前，我在楼下便利店买了杯热美式。自动门叮咚响了一声，屋里暖烘烘的，玻璃门上挂着一层薄薄的水汽，把街上的车灯晕成了很软的光斑。', 850],
    [nightHost, '白天路过便利店，总觉得它只是顺手买水的地方。可一到凌晨，整条街都暗下来，只有那一小块白炽灯光稳稳地亮着，像替还没回家的人留着一扇不锁的门。', 1000],
    [nightHost, '关东煮的锅子还在轻轻冒热气。收银台后面，值夜班的男生正一边清点面包日期，一边小声哼着一首老歌，看见有人进来，就抬起头很自然地说一声欢迎光临。', 850],
    [nightHost, '靠窗的高脚凳上坐着一位代驾师傅，把头盔搁在腿边，正捧着饭团慢慢吃。他的手机屏幕亮着，上面还停在刚刚结束的一单路线图。', 900],
    [nightHost, '过了一会儿，又进来一个背着琴包的女生，在冰柜前站了半分钟，最后拿了一盒温热的牛奶。付完钱，她把牛奶揣进外套口袋里暖手，推门走进了风里。', 950],
    [nightHost, '谁也没有和谁说话，但大家各自占着一小块安静的角落，彼此不打扰，却又莫名让人觉得踏实。原来深夜的孤独，有时候只需要一点微弱的人气就能接住。', 1050, '语速放缓，语气柔和有陪伴感'],
    [nightHost, '我们总以为，成年人要撑过那些难熬的夜晚，一定得靠什么惊天动地的办法。其实很多时候，不过是一杯温度刚好的豆浆，或者推门时那一声熟悉的叮咚。', 950],
    [nightHost, '它们不会替你把明天的难题解决掉，却会在你最累的那十分钟里，轻轻提醒你：别急着赶路，先喘一口气，热一热手再走。', 1000],
    [nightHost, '如果你今天也过得有点匆忙，不妨现在就放下手机，去倒半杯温水，或者把台灯调暗一格。没来得及做完的事，留给明早清醒的自己吧。', 950],
    [nightHost, '城市很大，总有一盏灯为你亮到天明。这里是深夜电台，我是沈听澜。愿你今晚睡得安稳，晚安。', 1500, '收尾轻柔，晚安前稍作停顿'],
  ],
}
const productVideo: ScriptPreset = {
  id: 'builtin-script-product-video', title: '视频配音剧本', description: '《给手机留个位》。茉莉演示折叠桌面手机支架，许闻川上手体验和提问，适合产品介绍类短视频。',
  lines: [
    [podcastHost, '我就回条消息，手机怎么又从杯子上滑下来了？', 250, '像刚伸手接住滑下来的手机，语气有点意外'], [moli, '杯子还得喝水呢。试试这个，折叠桌面手机支架。', 220, '带点笑意，清楚地说出产品名'], [podcastHost, '这薄薄一片，怎么用？', 180],
    [moli, '打开底座，把这块托板抬起来。手机往上一放，就立在桌面上了。', 300, '跟着手上的动作说，放手机前顿一下'], [podcastHost, '我坐低一点，能把屏幕朝我这边调吗？', 180], [moli, '可以。推一下托板，调到你看得顺眼的角度。开视频会的时候就不用一直举着手机了。', 230],
    [podcastHost, '那我待会儿一边吃饭一边看剧，能横着放吗？', 180], [moli, '能，直接横过来就行。底座还在原来那个位置。', 240], [podcastHost, '等会儿，我手机要没电了。立着还能接线吗？', 180], [moli, '看托槽中间这个缺口。充电线从这儿穿过去，插头就能接到手机底下。', 270],
    [podcastHost, '我这个手机壳挺厚，怎么知道放不放得下？', 210], [moli, '量一下带壳的厚度，再对照商品页写的适配尺寸。', 220], [podcastHost, '用完往回一合，刚好能塞进包里的小口袋。', 240, '像收好支架以后随口说一句'],
    [moli, '如果你桌上也缺个放手机的位置，点开商品卡，看看尺寸和款式，合适就带一个走。', 450, '自然收尾，说清楚商品卡'],
  ],
}
const listeningAnswerPauseMs = 5000
const riverSurvey: readonly PresetLine[] = [
  [chloe, 'Hi, Daniel. Are you coming to Saturday’s river survey? We’re recording where litter collects after it rains.'],
  [dean, 'I thought you needed people to pick it up. Should I bring gloves and a rubbish bag?'],
  [chloe, 'Leave those at home. This week we’ll take photos and mark the locations on a map. The council will send a clean-up team next Tuesday.'],
  [dean, 'All right. Is the old bridge still our meeting point?'],
  [chloe, 'The bridge is being repaired, so meet outside the visitor centre at nine. Bring a fully charged phone. We’ll work in pairs so one person can take photos while the other checks the map.', 850],
]
const museumAnnouncement: readonly PresetLine[] = [
  [chloe, 'Attention, everyone taking part in Friday’s museum visit. Please be at the school gate by eight forty-five. The coach leaves at nine. Bring a packed lunch because the museum café is closed for repairs. We’ll eat in the courtyard before returning to school.'],
  [chloe, 'You’ll get a sketchbook when you arrive, so there’s no need to bring one. You can sketch in the galleries, but please don’t take photographs there. After the visit, fill in the online feedback form by Monday. We’ll use your suggestions to plan next term’s trip.', 850],
]
const englishListeningExam: ScriptPreset = {
  id: 'builtin-script-english-listening-exam', title: '高三英语听力考试', description: 'Chloe 与 Dean 演绎的全英文听力模拟。包含校园情景短对话、河道调查长对话和参观通知，共六道选择题。短对话读一遍，长材料读两遍，每题留出作答时间。',
  lines: [
    [dean, 'Grade Twelve English listening practice. For each question, choose the best answer from A, B, and C.', 800],
    [dean, 'Part One. You will hear two short conversations. Each conversation will be played once.', 800], [dean, 'Question one. Listen to the following conversation.'],
    [chloe, 'The programme says the science film starts at three thirty. Shall we meet at twenty past three?'],
    [dean, 'They’ve moved it to a quarter to four. Let’s still meet at three twenty so we have time to get our tickets.', 750],
    [dean, 'What time will the science film begin? A. Three twenty. B. Three thirty. C. Three forty-five.', listeningAnswerPauseMs],
    [dean, 'Question two. Listen to the following conversation.'], [chloe, 'Shall I pick up the book we need for history? I can get to the library before it closes.'],
    [dean, 'Ms. Grant already lent me her copy. Could you print our notes while I finish the slides?'], [chloe, 'Sure. I’ll bring them to the classroom after lunch.', 750],
    [dean, 'What will the woman do next? A. Pick up a book. B. Print the notes. C. Finish the slides.', listeningAnswerPauseMs],
    [dean, 'Part Two. You will hear a longer conversation and an announcement. Each recording will be played twice.', 800],
    [dean, 'Listen to the conversation and answer questions three and four.'], ...riverSurvey, [dean, 'Now listen again.', 700], ...riverSurvey,
    [dean, 'Question three. What will the volunteers do on Saturday? A. Record where litter collects. B. Pick up litter. C. Help repair a bridge.', listeningAnswerPauseMs],
    [dean, 'Question four. Where will the volunteers meet? A. At the old bridge. B. At the council offices. C. At the visitor centre.', listeningAnswerPauseMs],
    [dean, 'Listen to the announcement and answer questions five and six.'], ...museumAnnouncement, [dean, 'Now listen again.', 700], ...museumAnnouncement,
    [dean, 'Question five. Why should students bring a packed lunch? A. The coach leaves early. B. The museum café is closed. C. They will eat on the coach.', listeningAnswerPauseMs],
    [dean, 'Question six. What should students do after the visit? A. Complete a feedback form. B. Return their sketchbooks. C. Upload their photographs.', listeningAnswerPauseMs],
    [dean, 'This is the end of the listening test.'],
  ],
}
const biteOfChina: ScriptPreset = {
  id: 'builtin-script-bite-of-china', title: '舌尖上的中国', description: '《四季与烟火》。美食纪录片旁白独白，从江南春笋讲到冬夜老汤，感受时间与火候赋予食物的风味。',
  lines: [
    [biteOfChinaNarrator, '中国拥有世界上最富戏剧性的自然景观，高原、山林、湖泊、海岸线，这种地理跨度，不仅塑造了多样的气候，也悄悄决定了中国人的餐桌。', 950],
    [biteOfChinaNarrator, '清晨五点，浙南山间的雾气还未散尽。老陈背着竹篓钻进毛竹林，寻找泥土下刚刚冒尖的春笋。', 850],
    [biteOfChinaNarrator, '春笋的赏味期限极短，从破土到下锅，往往只有短短几个小时。高端的食材，往往只需要采用最朴素的烹饪方式。', 1000],
    [biteOfChinaNarrator, '剥去层层笋衣，切作滚刀块，与自家腌制的咸肉一同入锅。无需繁复的香料，只需一勺清冽的山泉水，文火慢炖。', 850],
    [biteOfChinaNarrator, '两个小时后，油脂的丰腴渗入笋肉的纤维，山野的清甜又化解了咸肉的厚重。揭开锅盖的那一刻，满屋都是春天的气息。', 1050],
    [biteOfChinaNarrator, '而在两千公里外的西北老城，同样的清晨，属于一碗热气腾腾的手工牛肉面。', 900],
    [biteOfChinaNarrator, '拉面师傅双臂翻飞，一块普通的面团在反复揉压与拉伸之间，短短十几秒便化作细如发丝的银线，落入滚烫的牛骨高汤。', 900],
    [biteOfChinaNarrator, '一清、二白、三红、四绿，辣椒油泼上去的瞬间，香气顺着街巷飘散开来，唤醒了整座苏醒的城市。', 950],
    [biteOfChinaNarrator, '从南到北，从春笋到老汤，中国人用最寻常的柴米油盐，将四季流转的滋味，一一收进了三餐之中。', 1000],
    [biteOfChinaNarrator, '时间是食物的挚友，也是食物的死敌。无论脚步走得多远，在人的脑海中，只有故乡的味道，熟悉而又顽固。', 1400],
  ],
}
const leatherFactory: ScriptPreset = {
  id: 'builtin-script-leather-factory', title: '江南皮革厂倒闭了', description: '经典街头大喇叭清仓甩卖广播，从老板跑路讲到全场二十块，节奏拉满、气势十足。',
  lines: [
    [leatherHawker, '浙江温州！浙江温州！最大皮革厂，江南皮革厂倒闭了！', 450, '大喇叭开场喊话，高亢洪亮，前两句连喊拉满气势'],
    [leatherHawker, '王八蛋老板黄鹤吃喝嫖赌，欠下了三点五个亿，带着他的小姨子跑了！', 500, '愤慨激动，语速加快，咬牙切齿重读三点五个亿'],
    [leatherHawker, '我们没有办法，拿着钱包抵工资！', 400, '无奈又急切，声音干脆有力'],
    [leatherHawker, '原价都是一百多、两百多、三百多的钱包，现在统统二十块！统统二十块！', 500, '抑扬顿挫，价格越喊越高，最后两句二十块铿锵有力'],
    [leatherHawker, '黄鹤王八蛋，你不是人！我们辛辛苦苦给你干了大半年，你不发工资，你还我血汗钱！还我血汗钱！', 600, '情绪推到高潮，控诉感拉满，末尾两声喊得悲愤响亮'],
    [leatherHawker, '走过路过不要错过！全场真皮钱包、男款女款、长款短款，不管原价多少钱，今天一律二十块！', 450, '切回热情揽客节奏，利落明快'],
    [leatherHawker, '买不了吃亏，买不了上当！二十块钱你买不到一辆奔驰，也买不到一栋别墅，但你能买走江南皮革厂顶配真皮大钱包！', 450, '带点江湖幽默感，语速紧凑一气呵成'],
    [leatherHawker, '最后三天！清完拉倒！统统二十块，统统二十块，随便挑，随便选！', 700, '收尾再推一把高潮，清脆利落'],
  ],
}
const scriptPresets: readonly ScriptPreset[] = [nightRadio, productVideo, englishListeningExam, battleThroughHeavens, biteOfChina, leatherFactory]
export const STUDIO_BUILTIN_SCRIPT_IDS = scriptPresets.map(preset => preset.id)
function buildBuiltinScript({ id, title, description, lines }: ScriptPreset, now: number): StudioScript {
  return {
    id, title, description,
    lines: lines.map(([roleId, text, pauseAfterMs = STUDIO_DEFAULT_PAUSE_MS, speechInstruction], index) => ({
      id: id + '-' + (index + 1), roleId, text, pauseAfterMs, ...(speechInstruction ? { speechInstruction } : {}),
    })),
    createdAt: now, updatedAt: now,
  }
}
export function createBuiltinStudioScripts(now = Date.now()): StudioScript[] {
  return scriptPresets.map(preset => buildBuiltinScript(preset, now))
}
export function migrateBuiltinStudioPresets(
  roles: StudioRole[],
  scripts: StudioScript[],
  previousVersion: number,
  now = Date.now(),
): { roles: StudioRole[]; scripts: StudioScript[] } {
  if (previousVersion >= STUDIO_BUILTIN_CATALOG_VERSION) return { roles, scripts }
  const builtinRoles = createBuiltinStudioRoles(now)
  roles = roles.map(role => {
    if (previousVersion < 8 && (role.provider as string) === 'deepseek') {
      return { ...role, provider: 'fish', model: FISH_TTS_MODELS[0], voice: FISH_VOICE_PRESETS[0].value }
    }
    if (!role.builtin || role.createdAt !== role.updatedAt) return role
    const upgradePodcast = previousVersion < 3 && role.id === podcastHost && role.provider === 'xiaomi' && role.model === 'mimo-v2.5-tts' && (role.voice === '白桦' || role.voice === 'Dean')
    const upgradeVoiceDesign = previousVersion < 6 && sharedVoiceDesignRoles.has(role.id)
    if (!upgradePodcast && !upgradeVoiceDesign) return role
    const preset = builtinRoles.find(item => item.id === role.id)
    if (!preset?.voiceDesignPrompt) return role
    const { provider, model, voice, voiceDesignPrompt } = preset
    return { ...role, provider, model, voice, voiceDesignPrompt }
  })
  let retainedScripts = previousVersion < 2
    ? scripts.filter(script => script.id !== 'builtin-script-podcast' || script.createdAt !== script.updatedAt)
    : scripts
  if (previousVersion < 9) {
    retainedScripts = retainedScripts
      .filter(script => !removedBuiltinScriptIds.has(script.id) || script.createdAt !== script.updatedAt)
      .map(script => (script.id === nightRadio.id && script.createdAt === script.updatedAt ? buildBuiltinScript(nightRadio, now) : script))
  }
  const existingScripts = new Set(retainedScripts.map(script => script.id))
  const addedInVersion = new Map<string, number>([
    [nightRadio.id, 1], [productVideo.id, 2], [englishListeningExam.id, 5], [battleThroughHeavens.id, 7], [biteOfChina.id, 9], [leatherFactory.id, 10],
  ])
  const missingScripts = createBuiltinStudioScripts(now).filter(script => !existingScripts.has(script.id) && (addedInVersion.get(script.id) ?? 1) > previousVersion)
  const finalScripts = [...retainedScripts, ...missingScripts]
  const usedRoleIds = new Set(finalScripts.flatMap(script => script.lines.map(line => line.roleId)))
  if (previousVersion < 9) {
    roles = roles.filter(role => !role.builtin || !removedBuiltinRoleIds.has(role.id) || role.createdAt !== role.updatedAt || usedRoleIds.has(role.id))
  }
  const existingRoles = new Set(roles.map(role => role.id))
  const cast = new Set(missingScripts.flatMap(script => script.lines.map(line => line.roleId)))
  const reusedRoleIds = new Map<string, string>()
  const missingRoles: StudioRole[] = []
  for (const role of builtinRoles) {
    if (!cast.has(role.id) || existingRoles.has(role.id)) continue
    const match = roles.find(saved => saved.name === role.name && saved.provider === role.provider && saved.model === role.model && saved.voice === role.voice && saved.voiceDesignPrompt === role.voiceDesignPrompt
      && saved.speechInstruction === role.speechInstruction && saved.voiceRate === role.voiceRate)
    if (match) reusedRoleIds.set(role.id, match.id); else missingRoles.push(role)
  }
  for (const script of missingScripts) { for (const line of script.lines) line.roleId = reusedRoleIds.get(line.roleId) ?? line.roleId }
  return { roles: [...roles, ...missingRoles], scripts: finalScripts }
}

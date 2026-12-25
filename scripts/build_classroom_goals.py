"""为云曲库里每首作品生成一条独一无二的、有创意且有针对性的曲谱课堂提示词。

与 dist/classroom-setup.js 里那句固定模板不同，这里每条 goal 都由三部分组成：

1. 本曲独有的「谱面证据」——从 /api/scores/<id>/profile 读取的真实拍号、调号、
   速度与速度变化、声部编制与音域、力度记号、重复段落所在小节、识谱疑点、
   音级时长分布。每条都点名具体小节号/数字，绝不泛泛而谈。
2. 一个与这些证据相匹配的「教学母题」——如速度考古、调性迁徙、声部谈判、
   谱面疑点鉴定所、力度地形图、记忆宫殿等，共 36 个，各有不同的驱动问题、
   任务链、产出物与评价方式。
3. 由曲谱 id 确定性派生的「课堂情境 / 学段 / 课时 / 活动组合」——同一母题的
   曲子也会落到不同的角色情境与产出物上。

最后对全部 goal 做哈希去重校验，碰撞则加盐重生成，保证两两不同。

用法：
  python scripts/build_classroom_goals.py                 # 生成/刷新 goals.jsonl
  python scripts/build_classroom_goals.py --limit 20      # 只处理前 20 首（调试）
  python scripts/build_classroom_goals.py --show 5        # 打印前 5 条供审阅
"""
import argparse
import concurrent.futures
import hashlib
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / '.sites-runtime' / 'classroom-batch'
GOALS = OUT / 'goals.jsonl'
BASE = 'http://127.0.0.1:5173'


def get(url, timeout=90):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def title_of(p, fallback):
    return str(p.get('title') or fallback or '未命名作品').strip()[:80]


def fifths_name(v):
    try:
        n = int(v)
    except (TypeError, ValueError):
        return None
    names = {-7: '降C大调', -6: '降G大调', -5: '降D大调', -4: '降A大调',
             -3: '降E大调', -2: '降B大调', -1: 'F大调', 0: 'C大调',
             1: 'G大调', 2: 'D大调', 3: 'A大调', 4: 'E大调',
             5: 'B大调', 6: '升F大调', 7: '升C大调'}
    return names.get(n)


def pitch_class_name(pc):
    return {0: 'C', 1: '升C/降D', 2: 'D', 3: '升D/降E', 4: 'E', 5: 'F',
            6: '升F/降G', 7: 'G', 8: '升G/降A', 9: 'A', 10: '升A/降B', 11: 'B'}.get(pc, str(pc))


def as_int(value, default=0):
    """profile 里的速度/小节号可能是 'J= 68'、'深情地 .=70' 这类中文字符串。"""
    if isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return int(value)
    import re as _re
    m = _re.search(r'-?\d+(?:\.\d+)?', str(value or ''))
    return int(float(m.group())) if m else default


def evidence_lines(p):
    """把 profile 变成一串只属于这首曲子的、带具体数字的事实。"""
    facts = []
    n = p.get('measureCount') or 0
    facts.append('共 %d 小节 / %d 个音符' % (as_int(n), as_int(p.get('noteCount'))))

    meters = p.get('timeSignatures') or []
    if len(meters) == 1:
        facts.append('全曲 %s 拍' % meters[0].get('value'))
    elif len(meters) > 1:
        seq = '、'.join('%d小节转%s' % (as_int(m.get('measure'), 1), m.get('value')) for m in meters[:4])
        facts.append('拍号有变化（%s）' % seq)

    keys = p.get('keys') or []
    if keys:
        named = [fifths_name(k.get('fifths')) for k in keys]
        named = [x for x in named if x]
        uniq = list(dict.fromkeys(named))
        if len(uniq) > 1:
            facts.append('谱面调号先后出现 %s 等 %d 处标记（调号不等于实际调性，需听辨核验）'
                         % ('、'.join(uniq[:3]), len(keys)))
        elif uniq:
            facts.append('谱面调号标记为 %s（调号不等于实际调性，需听辨核验）' % uniq[0])
    else:
        facts.append('谱面未标注调号')

    tempo_changes = p.get('tempoChanges') or []
    tempo = p.get('tempo')
    if len(tempo_changes) > 1:
        seq = '、'.join('%d小节%s BPM' % (as_int(c.get('measure'), 1), as_int(c.get('bpm'))) for c in tempo_changes[:3])
        facts.append('速度记号多次改变（%s）' % seq)
    elif tempo:
        facts.append('原谱速度 %s BPM' % as_int(tempo))

    parts = p.get('parts') or []
    if parts:
        names = [str(x.get('name') or x.get('value')) for x in parts[:6]]
        facts.append('%d 个声部：%s' % (len(parts), '、'.join(names)))
        perc = [str(x.get('name')) for x in parts if x.get('percussion')]
        if perc:
            facts.append('其中含打击乐声部 %s' % '、'.join(perc[:3]))
        ranges = [x.get('pitchRange') for x in parts if x.get('pitchRange')]
        if ranges:
            lo = min(as_int(r[0]) for r in ranges)
            hi = max(as_int(r[1]) for r in ranges)
            facts.append('整体音域约 MIDI %d—%d' % (lo, hi))

    dyn = p.get('writtenDynamics')
    # score_profiles 统计的是「带力度信息的音符数」，不是独立的力度记号条目数。
    if isinstance(dyn, list) and dyn:
        facts.append('谱面有 %d 处独立力度或表情标记' % len(dyn))
    elif isinstance(dyn, (int, float)) and dyn:
        facts.append('约 %d 个音符带有力度信息（并非 %d 条独立力度记号）'
                     % (as_int(dyn), as_int(dyn)))

    issues = p.get('issues') or []
    if issues:
        codes = list(dict.fromkeys(str(x.get('code')) for x in issues))[:3]
        facts.append('谱面有 %d 处待核对疑点（%s），第 %d 小节起' % (len(issues), '、'.join(codes), as_int(issues[0].get('measure'), 1)))

    reps = p.get('repeatedMeasures') or []
    if reps:
        groups = sorted(reps, key=lambda x: -len(x.get('measures') or []))
        g = groups[0]
        ms = [as_int(m) for m in (g.get('measures') or [])][:6]
        facts.append('有 %d 组重复音型，最典型的一组出现在第 %s 小节' % (len(reps), '、'.join(map(str, ms))))

    tonal = (p.get('tonalEvidence') or {}).get('pitchClassDurations') or []
    if tonal:
        top = sorted(tonal, key=lambda x: -as_int(x.get('quarterBeats')))[:3]
        facts.append('音级时长占比最高的三个是 %s' % '、'.join(pitch_class_name(x.get('pitchClass')) for x in top))

    measures = p.get('measures') or []
    chord_ms = [as_int(m.get('measure')) for m in measures if m.get('chords')][:4]
    if chord_ms:
        facts.append('第 %s 小节标注了和弦' % '、'.join(map(str, chord_ms)))
    word_ms = [as_int(m.get('measure')) for m in measures if m.get('words')][:4]
    if word_ms:
        facts.append('第 %s 小节带有歌词/文字提示' % '、'.join(map(str, word_ms)))
    return facts[:9]


# ---- 36 个教学母题：各有不同的驱动问题、任务链、产出物与评价方式 ------------
# tag 表示这个母题最适合哪类曲子；build() 会按曲子特征打分后确定性挑选。
THEMES = [
    dict(tag='tempo', name='速度考古队',
         q='同一段旋律在不同速度下还是同一首曲子吗',
         chain='先用原谱速度完整聆听，再分别用明显更慢与更快的速度复听同一片段，记录每次速度改变了哪些音乐印象，最后回到谱面找速度记号作为依据，讨论作曲家写下的数字与演奏者自由度之间的边界。',
         product='一张「速度—情绪」对照卡，标明本曲速度与三次试验速度及各自的听感证据',
         assess='能否用快慢对比的听感加片段回放，而不是空泛的「我觉得」来支撑结论'),
    dict(tag='tempo', name='节拍器法庭',
         q='这首曲子该不该严格跟着节拍器走',
         chain='分成正反两方，一方主张严格守速，一方主张弹性处理；双方都必须从本曲的速度记号、拍号与重复段落里找证据，各做一次带播放的示范，最后轮流陈述并由全班投票。',
         product='一份双方各三条论据的辩论记录，以及本曲是否适合用节拍器的结论',
         assess='论据是否引用了真实谱面信息，且承认对方合理之处'),
    dict(tag='key', name='调性迁徙地图',
         q='转调把听众带到了什么地方',
         chain='按谱面调号变化把全曲切成若干区段，为每个区段选一种颜色或一种场景，画一张迁徙路线图；逐段复听时核对颜色是否与听感一致，讨论调号标注与实际听辨不一致时该相信谁。',
         product='一张标出听感转折点与情绪词的调性色彩地图',
         assess='地图上的每个转折点是否都能对应到刚听到的音乐片段'),
    dict(tag='key', name='调式色彩实验室',
         q='只用几个音为什么就能听出明亮或幽暗',
         chain='先统计本曲出现时间最长的几个音级，再用课堂乐器只弹这几个音做音色实验，逐步加入其余音级，记录色彩何时开始改变，最后回到全曲验证这个判断是否成立。',
         product='一份「音级配方表」，写明哪些音占多少时长、带来什么色彩',
         assess='结论是否建立在实际统计数字上，并说明统计不能替代听辨'),
    dict(tag='parts', name='声部谈判桌',
         q='如果只能保留两个声部，留哪两个',
         chain='先完整聆听，再逐次静音其余声部做对比复听，各组认领一个声部说明它不可替代的理由，通过协商选出保留方案并当场播放验证，讨论删掉声部后丢失的是什么。',
         product='一份写明保留与舍弃理由的「声部谈判纪要」',
         assess='是否用逐次静音的对比结果作为依据'),
    dict(tag='parts', name='复调追踪记',
         q='同一条旋律在别处又出现了吗',
         chain='给每个声部指定一名追踪员，凭听觉记录自己声部先后进入与重复的音型，遇到两条声部同时出现相似走向就标记出来，最后把各人的记录拼成一张时间轴，再看谱核对。',
         product='一张标出声部进出与交汇时刻的时间轴',
         assess='听记的声部进出能否在复听与谱面核对中被验证'),
    dict(tag='percussion', name='身体打击乐工坊',
         q='不用乐器能不能把节奏层搭起来',
         chain='先听辨本曲打击乐声部的节奏型，用拍手、跺脚、拍桌分声部模仿，再逐步叠加成合奏，随后关掉原曲只留人声节奏层，最后讨论记谱上的节奏与实际身体律动的差别。',
         product='一段分声部的身体打击乐合奏，附节奏型示意',
         assess='叠加后是否稳定，以及能否说出自己负责的是哪一层'),
    dict(tag='repeat', name='记忆宫殿',
         q='重复的音型是偷懒还是设计',
         chain='找出谱面标记为反复出现的乐句，逐组比较它们是原样重复还是带变化，为每组设计一个简单的记忆手势或图形，跟着全曲依次比划，最后讨论作曲家为什么在这里选择重复。',
         product='一份标出重复音型与配搭手势的「记忆地图」',
         assess='能否准确指出重复出现的乐句，并区分原样重复与变化重复'),
    dict(tag='repeat', name='变奏种子',
         q='一个短动机能长出多少种样子',
         chain='从本曲挑一个最短的、反复出现的音型当作种子，各组用改变节奏、改变音区、改变力度或改变声部分配的方式各长出一个变体，全班连起来播放成一条变奏链，再回头听原曲里的处理。',
         product='一条由全班变体组成的变奏链，每个变体注明改了哪一项',
         assess='变体是否明确改变了某一项音乐要素，且能说清与原型的差别'),
    dict(tag='issues', name='谱面疑点鉴定所',
         q='这份谱子有没有抄错或识别错的地方',
         chain='扮演校对员，先找出谱面标记的存疑的片段，逐个对照拍号时值与声部进出判断可能是记谱、识别还是演奏习惯造成，提出不改原谱前提下的核对办法，最后形成一份鉴定报告。',
         product='一份列出存疑片段、判断理由与核对方法的鉴定报告',
         assess='是否区分了「确定有误」与「只是可疑」，且不擅自改动原谱'),
    dict(tag='dynamics', name='力度地形图',
         q='强弱变化能不能画成一条地形线',
         chain='沿着音乐流动把谱面强弱起伏画成高低曲线，按曲线指挥一次全班哼唱，再复听原曲核对哪些地方的起伏与谱面不一致，讨论记谱力度与实际演奏力度的差异。',
         product='一张凭听感画出强弱起伏的地形曲线图（课后可用谱面校对）',
         assess='曲线是否对应到具体片段，且能解释不一致之处'),
    dict(tag='structure', name='结构领航员',
         q='听的人怎么知道自己走到哪儿了',
         chain='把这首较长作品按重复段、调号变化或速度变化切成几个航段，为每段起一个不带剧透的名字，做一次带路标的导听，中途暂停让同学判断当前位置，最后统计判断准确率。',
         product='一份含关键片段与路标名称的「导听航线图」',
         assess='路标是否落在真实结构位置上，中途判断是否有谱面依据'),
    dict(tag='short', name='一分钟微课堂',
         q='这么短的一首曲子能讲出什么',
         chain='每人只能用一句话说出本曲最特别的一处，把全部句子贴到黑板上合并同类项，挑出争议最大的两处各做一次带播放的验证，最后合作录一段一分钟导赏词。',
         product='一段不超过一分钟、点名具体乐句的导赏词',
         assess='是否避免了空泛形容词，且每人只贡献一个可验证的观察'),
    dict(tag='composer', name='作曲家的来信',
         q='如果作曲家要为这首曲子写一封信，他会叮嘱什么',
         chain='先只依据谱面能确认的事实列出清单，再区分哪些属于可查证的史料、哪些属于想象，以作曲家口吻写一封给演奏者的短信，信中每条叮嘱都要能指回谱面依据，最后朗读并互评。',
         product='一封标明「有据可查」与「合理想象」的短信',
         assess='是否守住史实与想象的边界，不编造生平与作品信息'),
    dict(tag='etude', name='把练习曲变成音乐会',
         q='技术难点怎样变成听众能听懂的表现',
         chain='先找出本曲重复出现的技术型音型，讨论它考验的是手指、气息还是配合，再设计一个把该难点变成音乐形象的讲法，配一次示范播放，最后说明技术训练与舞台表达如何互相成就。',
         product='一份把技术难点翻译成音乐形象的「音乐会导赏卡」',
         assess='是否点名了具体的音型与乐句，而非只谈练琴方法'),
    dict(tag='variation', name='主题变形实验室',
         q='主题被改到什么程度还算同一首',
         chain='锁定本曲的主题材料，逐段记录节奏、音区、织体、力度各被改动了哪一项，做一个「变形刻度尺」，把各段放上去，最后讨论辨认出主题靠的是哪一条最顽固的线索。',
         product='一把标出各段变形程度的刻度尺',
         assess='每个变形判断能否指回谱面上的具体改动'),
    dict(tag='dance', name='舞步解码',
         q='从谱面能不能反推出身体该怎么动',
         chain='依据拍号与速度先判断可能的律动类型，设计两组不同的身体律动方案，分别跟着音乐试做并投票，再从重复音型与重音位置找证据支持胜出方案，最后说明推测的限度。',
         product='一组带拍号与速度依据的律动方案说明',
         assess='是否把推测与谱面证据分开表述'),
    dict(tag='narrative', name='配乐导演',
         q='如果给一段画面配乐，该剪哪几段',
         chain='先给一个没有标准答案的简短情境，各组从本曲挑一段最贴切的片段并说明依据，播放各自片段比较效果，讨论同一段音乐换一个情境后意义如何改变，最后剪辑成一条班级版配乐。',
         product='一份注明起止片段与选择理由的配乐剪辑单',
         assess='选择理由是否落在速度、力度、织体等可听要素上'),
    dict(tag='culture', name='地域声音田野',
         q='这首曲子的地方色彩藏在哪个音里',
         chain='先统计音级时长分布，找出占比突出或明显缺席的音级，试着用课堂乐器搭出这个音阶，再听一遍全曲核对色彩，讨论只凭音级统计能不能断定地域或民族风格。',
         product='一份音阶搭建记录，附「能推断」与「不能推断」两栏',
         assess='是否明确说出统计方法的边界'),
    dict(tag='chord', name='和弦情绪板',
         q='谱面上标出的和弦能替我们说出什么',
         chain='找到谱面标注和弦色彩鲜明的片段，逐个用课堂乐器弹出并让同学选一个词形容，汇总成情绪板；再复听这些片段的完整织体，讨论单看和弦标记与听到实际音响的差距。',
         product='一张标出关键和弦听感与情绪词的情绪板',
         assess='是否区分了和弦标记与真实和声，不把标注当结论'),
    dict(tag='words', name='词曲咬合',
         q='歌词落在这些音上合适吗',
         chain='找到带歌词或文字的段落，逐句对照字数、重音与旋律走向，试着把词换到别的位置读一遍，比较两种处理的语气差异，最后讨论记谱里的文字提示能告诉我们多少。',
         product='一份标注哪句词配哪种旋律走向的词曲对照表',
         assess='对照是否具体到乐句，且承认资料有限'),
    dict(tag='range', name='音区角色扮演',
         q='高低音区是不是在扮演不同角色',
         chain='依据各声部音域把全曲分成高、中、低三个角色，为每个角色设计一句台词，跟着音乐在对应音区出现时念出，最后讨论音区与角色感之间的联系是听出来的还是想出来的。',
         product='一份标出音域范围与出场时机的「角色表」',
         assess='角色出场是否对应真实音区数据'),
    dict(tag='meter', name='变拍侦查',
         q='拍号一变，身体会先发现还是耳朵先发现',
         chain='标出节拍或速度改变的地方，先不告诉同学位置播放一遍，让大家举手示意觉得哪里变了，再对照谱面公布答案，第二次带着数拍复听，最后讨论记谱变更与听觉感受为何不完全同步。',
         product='一张「猜测位置 vs 实际位置」对照表',
         assess='能否听出具体的变化位置，并解释错判的原因'),
    dict(tag='dense', name='织体分层积木',
         q='这么多音符是怎么叠起来的',
         chain='按声部把本曲想象成几块积木，先只听一块，再逐块叠加，每加一块记录听感变化，最后讨论密度大的段落里如何还能听清主线，以及逐次静音这种办法的局限。',
         product='一张标出叠加顺序与听感变化的「积木图」',
         assess='叠加顺序是否对应真实声部，且说明了方法局限'),
    dict(tag='quiet', name='休止符的重量',
         q='没有声音的片刻算不算音乐',
         chain='统计本曲休止较多的段落，挑一处做「有声 / 静默」两种版本的聆听对比，讨论休止在结构里承担什么作用，再为这处休止设计一种不用出声的课堂表现方式。',
         product='一份标出休止片刻与两种听感差异的记录',
         assess='是否落实到具体片段而非泛谈留白'),
    dict(tag='debate', name='策展人会议',
         q='只选三个片段，怎么让别人听懂整首',
         chain='每组的展位只能放三个片段，必须覆盖本曲最有辨识度的开头、一处变化与一处结尾，为每片段写一句展签并标注该片段的听觉辨识特征，轮流导览后全班互评哪组选得最省力。',
         product='一份含三段起止片段与展签的策展方案',
         assess='选段是否覆盖结构关键位置，展签是否可验证'),
    dict(tag='game', name='听辨闯关',
         q='能不能只靠耳朵认出刚才那一段',
         chain='设计三关：听片段找它在开头中段还是结尾、听两个片段判断哪个先出现、听静音后的版本说出少了哪个声部；每关回放音频公布答案并说明错因，最后讨论游戏化听辨训练能练到什么。',
         product='一份含三关题目、答案片段位置与错因分析的关卡卡',
         assess='答案是否可核对，错因是否指向具体音乐要素'),
    dict(tag='radio', name='导赏电台',
         q='三十秒里怎么把这首曲子介绍给没听过的人',
         chain='每人写一句必须含一个具体听觉细节的导赏词（音色、强弱、声部进出皆可），录成一段接力的电台稿，中间插入两次真实播放片段，最后回听检查有没有哪句查无实据。',
         product='一份标注在哪段音乐后插入的电台稿',
         assess='每句是否含可核对的数字，且不编造史实'),
    dict(tag='build', name='声音建筑',
         q='如果把这首曲子画成一栋楼，梁柱在哪',
         chain='把重复出现的音型当梁柱、把变化段当门窗，画一张结构立面图并标上各段听觉特征，按图做一次导听，最后讨论这个类比帮我们看清了什么、又遮住了什么。',
         product='一张带段落听感标注的声音建筑图',
         assess='类比是否落到具体结构，且说清了类比的局限'),
    dict(tag='workshop', name='改编工作坊',
         q='换一件乐器，这首曲子还成立吗',
         chain='先确认本曲声部编制，各组挑一个声部设想换成另一件课堂乐器，说明音色与音域是否容许，用现有条件试奏或哼唱一小段验证，最后讨论原编制的不可替代之处。',
         product='一份写明原声部、拟换乐器与音域理由的改编提案',
         assess='是否核对过音域，且承认只是设想'),
    dict(tag='detective', name='时间码侦探',
         q='只给一段音频，能不能找到它在曲中的位置',
         chain='先只看谱面证据列表不看曲名，猜一猜这是什么性格的作品并写下理由；再完整聆听，逐条核对哪些猜对了、哪些被推翻，最后讨论「看谱」与「听音」各自能提供什么。',
         product='一份「听前猜测 / 听后核对」双栏记录',
         assess='猜测是否基于列出的真实数据，且诚实标注被推翻的项'),
    dict(tag='contrast', name='两段对照实验',
         q='开头和结尾到底差在哪',
         chain='取开头与结尾各一段等长片段做 A/B 对照，从速度、力度、声部、音区、和弦标注五项里各打一个分，找出差异最大的一项，再回全曲看这个变化是怎样逐步发生的。',
         product='一张五项听感对照评分表（附片段起止位置描述）',
         assess='每一项判断是否有谱面或听辨依据'),
    dict(tag='teach', name='小老师备课',
         q='要把这首曲子教给低一个年级的人，先讲哪一件事',
         chain='各组从本曲里挑一个「非讲不可」的知识点，设计一道只用一次播放就能做的提问，互换作答并互评题目是否清楚，最后票选最容易让初学者听懂的那一个。',
         product='一张含一个知识点、一道播放提问与预期答案的备课卡',
         assess='提问是否能在一次播放内回答，且不超出谱面证据'),
    dict(tag='math', name='节奏算账',
         q='这一句的音符时值真的加得起来吗',
         chain='挑一处含疑点或节奏密集的片段，按拍号算出应有拍数，再把谱面各声部的时值逐项相加，看看是否吻合，讨论不吻合时可能是记谱、识别还是声部叠加造成，全程不改原谱。',
         product='一张写明拍号、应有拍数与实际相加结果的算账单',
         assess='计算是否对得上具体的拍数，且没有擅自改动原谱'),
    dict(tag='archive', name='版本比对档案',
         q='曲库里同名或相近的作品该怎样区分',
         chain='先记录本曲标题、时长、声部与速度作为身份卡，再说明仅凭标题为什么不足以区分版本，设计一套给档案用的编号规则，最后讨论在没有内容指纹时哪些信息最可靠。',
         product='一张含四项可核对数据的「作品身份卡」',
         assess='身份卡是否全部来自谱面实测，而非标题猜测'),
    dict(tag='sense', name='通感画布',
         q='如果用颜色或线条记下这首曲子，会是什么样',
         chain='每人边听边用颜色与线条做速写，之后把作品贴成一排，找出大家不约而同画在同一片段的地方，回谱面查那里发生了什么，最后讨论通感是共通还是个人经验。',
         product='一张标注了共鸣听感与画面联想的集体画布',
         assess='共鸣点是否能对应到具体的谱面变化'),
]


# ── 史脉 + 大单元：文化理解素养的落点 ────────────────────────────────────
# 每一条同时给出「时代坐标」「同时期的中国」「中西对照」三样东西。
# 目的不是让学生背年代，而是让作品回到它诞生的世界里去解释"为什么长成这样"。
# 涉及具体年份的表述一律给到"约"或公认节点；模型若不确定，硬约束要求写"待核"。
ERAS = [
    dict(key='baroque', name='巴洛克时期', span='约1600—1750',
         match=['巴赫', 'Bach', '亨德尔', 'Handel', '维瓦尔第', 'Vivaldi', '斯卡拉蒂', 'Scarlatti',
                '帕赫贝尔', 'Pachelbel', '泰勒曼', 'Telemann', '吕利', 'Lully', '库普兰', 'Couperin',
                '赋格', 'Fugue', '平均律', 'BWV', '组曲', 'Suite', '协奏曲', 'Concerto', '前奏曲', 'Prelude'],
         west='通奏低音支撑复调织体，协奏曲、赋格、组曲等体裁定型；装饰音是演奏者的必备语言，情绪学说主导表达。',
         cn='中国正值明末清初：昆曲鼎盛（汤显祖《牡丹亭》成书于 1598 年前后），古琴流派林立，'
            '朱载堉在《律学新说》（1584）提出十二平均律。',
         bridge='朱载堉的十二平均律比巴赫《平均律键盘曲集》（1722）早约一百四十年——'
                '两条路各自解决了"十二个音如何自由转调"这同一个难题。',
         culture='同一时期的东西方都在用各自的数学与乐器解决"调"的问题，音乐不是从欧洲单线长出来的。',
         unit_title='秩序与装饰', unit_idea='规则越严格，装饰越自由',
         unit_q='当低音固定不动，上面的声部能走多远',
         unit_chain=['听见低音：通奏低音到底是什么', '一条旋律的模仿游戏：赋格怎么长出来',
                     '装饰音：演奏者的二度创作', '单元展演：把装饰弹给同学听'],
         unit_slice='用一首具体作品认识"固定框架 + 自由装饰"这条巴洛克的核心经验'),

    dict(key='classical', name='古典主义时期', span='约1750—1820',
         match=['莫扎特', 'Mozart', '海顿', 'Haydn', '贝多芬', 'Beethoven', '奏鸣曲', 'Sonata',
                '交响', 'Symphony', '小步舞', 'Minuet', 'K.', 'KV'],
         west='奏鸣曲式与交响曲套曲定型，主调织体取代复调，音乐追求清晰、对称与可歌唱的旋律。',
         cn='中国正值清乾隆年间：1790 年四大徽班陆续进京，京剧由此逐步成型；文人琴乐与民间器乐（弦索、吹打）并行。',
         bridge='西方把音乐写进严格的形式，中国把唱腔与身段打磨成程式——两者都在建立"可传承的规范"。',
         culture='同一时代，一个用乐谱固定结构，一个用口传与程式保存经验，传承方式本身就是文化差异。',
         unit_title='形式的诞生', unit_idea='形式不是束缚，是让陌生人也能听懂的语言',
         unit_q='为什么一段音乐要"出发—发展—回家"',
         unit_chain=['主题与动机：一句话怎么变成一段', '奏鸣曲式：出发、迷路、回家',
                     '力度与句法：古典的"说话方式"', '单元展演：听出"回家"的那一刻'],
         unit_slice='借一首作品听出"陈述—发展—再现"的骨架'),

    dict(key='romantic', name='浪漫主义时期', span='约1820—1900',
         match=['肖邦', 'Chopin', '李斯特', 'Liszt', '舒曼', 'Schumann', '勃拉姆斯', 'Brahms',
                '舒伯特', 'Schubert', '门德尔松', 'Mendelssohn', '柴可夫斯基', 'Tchaikovsky',
                '格里格', 'Grieg', '德沃夏克', 'Dvorak', '夜曲', 'Nocturne', '圆舞曲', 'Waltz',
                '叙事曲', 'Ballade', '练习曲', 'Etude', '狂想曲', 'Rhapsody', '艺术歌曲', 'Lied'],
         west='标题音乐与性格小品兴盛，钢琴被当作"小型乐队"，民族乐派用民间音调建构国家身份，个人情感被推到前台。',
         cn='中国经历鸦片战争后的西乐东渐：教会学校、军乐队与新式学堂带来五线谱；二十世纪初学堂乐歌兴起（沈心工、李叔同）。',
         bridge='西方把民间音调写进音乐会，中国把外来曲调填进新词——同一件事的两面：用音乐塑造国民。',
         culture='"民族性"不是天然存在，是十九世纪各地音乐家有意识建构出来的。',
         unit_title='个人的声音', unit_idea='当音乐开始说"我"',
         unit_q='音乐什么时候开始替一个人说话',
         unit_chain=['标题与无标题：音乐能不能说出具体的事', '钢琴的性格小品',
                     '民族乐派：把民歌写进音乐会', '单元展演：为一段私人记忆选一首曲子'],
         unit_slice='从一首作品听出"个人情感"如何变成一种公共语言'),

    dict(key='modern', name='二十世纪现代音乐', span='约1900 年至今',
         match=['德彪西', 'Debussy', '拉威尔', 'Ravel', '斯特拉文斯基', 'Stravinsky', '巴托克', 'Bartok',
                '勋伯格', 'Schoenberg', '肖斯塔科维奇', 'Shostakovich', '普罗科菲耶夫', 'Prokofiev',
                '格什温', 'Gershwin', '爵士', 'Jazz', '印象'],
         west='印象主义、十二音、爵士与噪音进入作品，调性与节拍被重新定义，作曲家开始把"规则本身"当作材料。',
         cn='中国进入新音乐建设期：萧友梅、黄自建立专业音乐教育，贺绿汀《牧童短笛》（1934）让中国旋律站上钢琴，'
            '抗战歌咏运动席卷全国。',
         bridge='西方在拆解调性，中国在建立专业作曲体系——一个往外推边界，一个往里建地基。',
         culture='同一时期，"现代"在不同国家意味着完全不同的事。',
         unit_title='拆掉规则之后', unit_idea='当所有规则都可以被改写，音乐还靠什么成立',
         unit_q='没有调性、没有节拍，音乐还剩下什么',
         unit_chain=['色彩优先：印象主义怎么听', '节奏的革命',
                     '噪音也是材料', '单元展演：用一件"非乐器"做声音'],
         unit_slice='用一首作品体验"规则被重新定义"的瞬间'),

    dict(key='china', name='中国传统音乐', span='口传与谱传并行',
         match=['茉莉花', '民歌', '小调', '山歌', '号子', '戏曲', '京剧', '昆曲', '二胡', '古筝', '琵琶',
                '笛', '箫', '唢呐', '丝竹', '吹打', '广东音乐', '江南', '云南', '新疆', '蒙古', '藏族',
                '牧童', '牧歌', '康定', '送别', '彩云追月', '金蛇狂舞', '梁祝'],
         west='同期西方大致经历从巴洛克到浪漫主义的演变（见各时代条目）。',
         cn='中国音乐以五声为骨、以腔韵为魂，靠口传心授与工尺谱流传；器乐合奏讲究"你繁我简、你高我低"的支声关系。',
         bridge='西方用功能和声纵向叠置，中国用支声与腔韵横向生长——同样是多声，逻辑完全不同。',
         culture='用西方的"和声"去听中国合奏，会听漏掉最有价值的那一部分。',
         unit_title='口传与谱传', unit_idea='没有乐谱的音乐，靠什么活下来',
         unit_q='一首没有写下来的曲子，怎么传到今天',
         unit_chain=['腔与韵：为什么中国音乐"唱"着走', '支声：你繁我简的合奏智慧',
                     '工尺谱与口传心授', '单元展演：把一首民歌改成我们的版本'],
         unit_slice='从一首作品听出"腔韵"与"支声"这两条中国音乐的底层逻辑'),

    dict(key='film', name='当代与影视音乐', span='约1900 年至今',
         match=['电影', '配乐', '主题曲', 'OST', 'Interstellar', '天空之城', '久石让', '汉斯',
                'John Williams', '流行', 'Pop', 'Rock', '摇滚', '民谣', '动漫', '游戏'],
         west='电影配乐继承晚期浪漫派的乐队语言，用主导动机给角色"贴标签"；流行音乐把录音本身当作作品。',
         cn='中国当代音乐在民族器乐、流行与影视配乐之间互相借用，五声调式常被当作"中国味"的快捷符号。',
         bridge='"中国风"往往靠五声 + 滑音 + 民族乐器这套符号，这套符号是当代建构的，不是古代原样。',
         culture='听得出"符号"与"真传统"的差别，是这一课最重要的文化判断。',
         unit_title='声音的第二次生命', unit_idea='当音乐被放进画面，它还是原来的它吗',
         unit_q='同一段音乐换一个画面，意思会变吗',
         unit_chain=['主导动机：给角色贴标签', '画面与音乐的错位',
                     '流行与录音：作品还是现场吗', '单元展演：为一段无声画面配乐'],
         unit_slice='用一首作品看清"音乐意义如何被语境改写"'),
]

DEFAULT_ERA = dict(
    key='general', name='未标注时代', span='按体裁、编制与记谱方式判断',
    west='西方音乐大致沿"格里高利圣咏→复调→巴洛克→古典→浪漫→二十世纪"演进；'
         '判断一首作品的位置，先看体裁、编制与记谱方式，而不是先看它好不好听。',
    cn='中国音乐大致沿"先秦礼乐→汉唐歌舞→宋元戏曲→明清俗曲→近现代新音乐"演进；'
       '二十世纪以后，专业创作、民间乐种与流行音乐三条线并行。',
    bridge='两条脉络是并行关系，不是先后关系：西方进入巴洛克时，中国正值明清戏曲与器乐合奏的高峰；'
           '西方开始拆解调性时，中国正在建立专业作曲体系。',
    culture='先判断"它属于哪个世界"，再谈它好不好听——这是文化理解的第一步。',
    unit_title='一首曲子的一生', unit_idea='作品不是孤立的，它长在时代、体裁与听众之间',
    unit_q='这首曲子为什么长成这个样子',
    unit_chain=['它从哪里来：体裁与场合', '它怎么被听见：当时的听众',
                '它怎么被传下来：乐谱与录音', '单元展演：我们来导赏'],
    unit_slice='把一首作品放回它的时代与场合')


# 2026-12-04：补充常见作曲家与体裁关键词。原表只覆盖最出名的十几位，
# 结果 45% 的曲目落到"未标注时代"的通用条目，史脉就变成了泛泛而谈。
_EXTRA_MATCH = {
    'baroque': ['泰勒曼', 'Telemann', '布克斯特胡德', 'Buxtehude', '科雷利', 'Corelli',
                '拉莫', 'Rameau', '托卡塔', 'Toccata', '恰空', 'Chaconne',
                '帕萨卡利亚', 'Passacaglia', '大键琴', 'Harpsichord', '众赞歌', 'Chorale'],
    'classical': ['格鲁克', 'Gluck', '克莱门蒂', 'Clementi', '库劳', 'Kuhlau',
                  '迪亚贝利', 'Diabelli', '胡梅尔', 'Hummel', '小奏鸣曲', 'Sonatina',
                  '车尔尼', 'Czerny', '拜厄', 'Beyer'],
    'romantic': ['拉赫玛尼诺夫', 'Rachmaninoff', '圣桑', 'Saint-Saens', '瓦格纳', 'Wagner',
                 '威尔第', 'Verdi', '普契尼', 'Puccini', '罗西尼', 'Rossini', '柏辽兹', 'Berlioz',
                 '马勒', 'Mahler', '布鲁克纳', 'Bruckner', '西贝柳斯', 'Sibelius',
                 '穆索尔斯基', 'Mussorgsky', '里姆斯基', 'Rimsky', '鲍罗丁', 'Borodin',
                 '斯美塔那', 'Smetana', '福雷', 'Faure', '萨蒂', 'Satie', '帕格尼尼', 'Paganini',
                 '施特劳斯', 'Strauss', '比才', 'Bizet', '奥芬巴赫', 'Offenbach',
                 '格拉纳多斯', 'Granados', '阿尔贝尼兹', 'Albeniz', '塔雷加', 'Tarrega',
                 '卡尔卡西', 'Carcassi', '浪漫曲', 'Romance', '即兴曲', 'Impromptu',
                 # 古典吉他学派：这一批在曲库里占比很高，全是十九世纪
                 '索尔', '朱利亚尼', 'Giuliani', '卡鲁里', 'Carulli', '科斯特', 'Coste',
                 '阿瓜多', 'Aguado', '庞塞', 'Ponce', '布鲁赫', 'Bruch', '罗德里戈', 'Rodrigo',
                 '维拉-罗伯斯', 'Villa-Lobos', '吉他', 'Guitar',
                 '间奏曲', 'Intermezzo', '无词歌', 'Songs without Words'],
    'modern': ['巴伯', 'Barber', '科普兰', 'Copland', '布里顿', 'Britten', '梅西安', 'Messiaen',
               '利盖蒂', 'Ligeti', '潘德列茨基', 'Penderecki', '武满彻', 'Takemitsu',
               '伯恩斯坦', 'Bernstein', '十二音', '序列', '微分音'],
    'china': ['贺绿汀', '黄自', '萧友梅', '王建中', '储望华', '黎英海', '赵季平', '谭盾',
              '陈钢', '何占豪', '刘天华', '华彦钧', '阿炳', '聂耳', '冼星海', '丁善德',
              '朱践耳', '鲍元恺', '张朝', '改编曲', '民歌改编', '五声', '民族调式'],
    'film': ['坂本龙一', 'Sakamoto', '汉斯·季默', 'Hans Zimmer', '莫里康内', 'Morricone',
             '宫崎骏', '迪士尼', 'Disney', '音乐剧', 'Musical', '动画', '纪录片'],
}
for _era in ERAS:
    _era['match'] = _era['match'] + _EXTRA_MATCH.get(_era['key'], [])


def era_for(title, p):
    """按标题关键词判断时代；判不出就退回通用条目（不硬套）。"""
    text = (str(title or '') + ' ' + str(p.get('sourceTitle') or '')).lower()
    best, score = None, 0
    for era in ERAS:
        hits = sum(1 for kw in era['match'] if kw.lower() in text)
        if hits > score:
            best, score = era, hits
    return best or DEFAULT_ERA


# ── 翻转课堂：课前 / 课中 / 课后，按学段给不同强度 ──
FLIP = {
    'primary': dict(
        pre='只做一件事：完整听两遍，用三个词或一幅画记下"哪里让你觉得不一样"，不查资料、不写笔记。',
        post='把这首曲子放给家里人听一遍，让他们猜它是什么年代的，再告诉他们答案和你的理由。'),
    'junior': dict(
        pre='看一段 3 分钟微课（本课的时代与体裁），完成听赏任务单上的三个问题：'
            '这段音乐原来在什么场合演奏、你听到几种"层次"、哪一处最不像你平时听的流行歌。',
        post='找一首同时期或同体裁的另一首作品，做一张两栏对照卡（相同点 / 不同点），下节课带来。'),
    'senior': dict(
        pre='看微课并查两条可核实的史料（时代、体裁或首演情况），准备一个 1 分钟口头汇报：'
            '关于这首作品"最反直觉的一个发现"。',
        post='写 200 字短评：这首作品在今天还成立吗？必须引用一次课堂上听到的具体片段。'),
}

FALLBACK_TAGS = ['debate', 'game', 'radio', 'build', 'workshop', 'detective',
                 'contrast', 'teach', 'archive', 'sense']


def tags_for(p, title):
    """按真实谱面特征给作品打标签，决定哪些教学母题最贴切。"""
    tags = []
    t = str(title or '')
    meters = p.get('timeSignatures') or []
    keys = p.get('keys') or []
    parts = p.get('parts') or []
    issues = p.get('issues') or []
    reps = p.get('repeatedMeasures') or []
    changes = p.get('tempoChanges') or []
    measures = p.get('measures') or []
    n = p.get('measureCount') or 0
    dyn = p.get('writtenDynamics')

    if len(changes) > 1:
        tags += ['tempo', 'tempo']
    elif p.get('tempo'):
        tags.append('tempo')
    if len(meters) > 1:
        tags += ['meter', 'meter']
    if len(keys) > 1 or len({k.get('fifths') for k in keys}) > 1:
        tags += ['key', 'key']
    elif keys:
        tags.append('key')
    if len(parts) >= 4:
        tags += ['parts', 'parts', 'dense']
    elif len(parts) >= 2:
        tags += ['parts', 'parts']
    if any(x.get('percussion') for x in parts):
        tags += ['percussion', 'percussion']
    if len(reps) >= 3:
        tags += ['repeat', 'repeat', 'variation']
    elif reps:
        tags.append('repeat')
    if issues:
        tags += ['issues', 'issues', 'math']
    if isinstance(dyn, list) and dyn or isinstance(dyn, (int, float)) and dyn:
        tags.append('dynamics')
    if n >= 120:
        tags += ['structure', 'structure']
    elif n <= 16:
        tags += ['short', 'short']
    if any(m.get('chords') for m in measures):
        tags.append('chord')
    if any(m.get('words') for m in measures):
        tags += ['words', 'words']
    ranges = [x.get('pitchRange') for x in parts if x.get('pitchRange')]
    if ranges and max(as_int(r[1]) for r in ranges) - min(as_int(r[0]) for r in ranges) > 48:
        tags.append('range')
    if re_any(t, ['练习曲', 'Etude', 'étude', 'Study', '练习']):
        tags += ['etude', 'etude']
    if re_any(t, ['变奏', 'Variation', 'Var.', 'BWV 988']):
        tags += ['variation', 'variation']
    if re_any(t, ['圆舞曲', 'Waltz', '舞曲', 'Dance', 'Polka', 'March', '进行曲', 'Minuet', '小步舞']):
        tags += ['dance', 'dance']
    if re_any(t, ['巴赫', 'Bach', '亨德尔', 'Handel', '莫扎特', 'Mozart', '贝多芬', 'Beethoven',
                  '肖邦', 'Chopin', '李斯特', 'Liszt', '舒伯特', 'Schubert', '斯卡拉蒂', 'Scarlatti']):
        tags.append('composer')
    if re_any(t, ['致爱丽丝', '茉莉花', '民歌', '小星星', '康定', '北京欢迎你', '我和你', '送别']):
        tags += ['culture', 'culture']
    if re_any(t, ['电影', '配乐', '主题曲', 'OST', 'Interstellar', '天空之城']):
        tags.append('narrative')
    tonal = (p.get('tonalEvidence') or {}).get('pitchClassDurations') or []
    if tonal:
        tags.append('key')
    rests = sum(as_int(m.get('rests')) for m in measures)
    if rests > n * 2:
        tags.append('quiet')
    # 通用兜底，保证任何曲子都有候选（只在完全没有强特征时才参与挑选）
    tags += FALLBACK_TAGS
    return tags


def re_any(text, words):
    return any(w.lower() in text.lower() for w in words)


# ---- 课堂情境 / 学段 / 课时 / 活动：由曲谱 id 确定性派生 ----------------------
ROLES = [
    '博物馆策展人', '电台导赏主播', '乐队排练指挥', '唱片企划', '音乐记者',
    '剧场导演', '游戏关卡设计师', '声音建筑师', '田野调查员', '档案管理员',
    '辩论赛主席', '导览志愿者', '配乐剪辑师', '工作坊带领者', '乐评撰稿人',
]
PRODUCTS = [
    '一张可贴在墙上的图示', '一段三十秒的口头导赏', '一份小组合作完成的清单',
    '一次带播放的全班示范', '一张对照表', '一份可传给下一届的档案卡',
    '一条由全班接力完成的作品', '一份带听感标注的提案',
]
STAGES = [
    ('primary', '小学三年级', '小学'),
    ('primary', '小学五年级', '小学'),
    ('junior', '初中一年级', '初中'),
    ('junior', '初中二年级', '初中'),
    ('senior', '高中一年级', '高中'),
    ('senior', '高中二年级', '高中'),
]

# 2026-12-01 按曲目客观难度推荐学段（老师要求：从曲子推学段，不是把长曲改短）。
# 难度分数只用谱面客观属性：小节数/音符数/声部数/音域跨度/调号与速度变化。
# 2026-12-03 修正：短小但高难的专业体裁（赋格/组曲/奏鸣曲/协奏曲/练习曲/大 Op 号）
# 不能只因小节音符少就判小学；体裁关键词优先，客观字段缺失时不再默认小学。
_ADVANCED = re.compile(
    r'fugue|赋格|well.tempered|平均律|sonata|奏鸣曲|suite|组曲|concerto|协奏曲|'
    r'etude|étude|练习曲|caprice|随想曲|rhapsody|狂想曲|nocturne|夜曲|polonaise|'
    r'partita|帕蒂塔|invention|创意曲|overture|序曲|symphony|交响|sonatina|'
    r'prélude|prelude.|前奏曲|variations?|变奏曲|aria|咏叹调|cantata|康塔塔|'
    r'mass|弥撒|requiem|安魂曲|op\.\s*\d{2,}|bwv|k\.\s*\d{3,}', re.I)


def stage_for_score(p, seed):
    n = as_int(p.get('measureCount'))
    notes = as_int(p.get('noteCount'))
    parts = len(p.get('parts') or [])
    # 体裁优先：专业/复杂体裁直接落到初中或高中，不再被小节数拉回小学。
    adv = bool(_ADVANCED.search(str(p.get('title') or '') + ' ' + str(p.get('sourceTitle') or '')))
    span = 0
    rng = p.get('range') or {}
    if isinstance(rng, dict):
        try:
            span = as_int(rng.get('max')) - as_int(rng.get('min'))
        except Exception:
            span = 0
    elif isinstance(rng, (list, tuple)) and len(rng) >= 2:
        try:
            span = as_int(rng[1]) - as_int(rng[0])
        except Exception:
            span = 0
    changes = len(p.get('keys') or []) + len(p.get('tempoChanges') or [])
    # 分档阈值：短小简单→小学，长大复杂→高中
    score = 0
    score += 0 if n <= 40 else 1 if n <= 80 else 2 if n <= 160 else 3 if n <= 320 else 4
    score += 0 if notes <= 600 else 1 if notes <= 1500 else 2 if notes <= 4000 else 3 if notes <= 9000 else 4
    score += 0 if parts <= 2 else 1 if parts <= 4 else 2
    score += 0 if span <= 36 else 1 if span <= 60 else 2
    score += 0 if changes <= 2 else 1
    # 总分 0~13 平分为三档，内部用 seed 确定性选两个年级之一
    # 2026-12-03：专业体裁至少初中；客观字段全缺(分数为0)也不再默认小学，改初中兜底。
    if adv:
        band = [STAGES[2], STAGES[3], STAGES[4], STAGES[5]]
    elif score <= 3:
        band = [STAGES[2], STAGES[3]] if (n == 0 and notes == 0) else [STAGES[0], STAGES[1]]
    elif score <= 8:
        band = [STAGES[2], STAGES[3]]
    else:
        band = [STAGES[4], STAGES[5]]
    return pick(band, seed + '|stage')


# 2026-12-03 时长跟学段绑定：小学不排 90 分钟（旧逻辑 duration 与学段独立随机）。
def duration_for_stage(stage_key, seed):
    pool = [20, 35, 40] if stage_key == 'primary' else ([35, 40, 45] if stage_key == 'junior' else [40, 45, 90])
    return pick(pool, seed + '|duration')

DURATIONS = [20, 35, 40, 45, 90]
FEATURE_SETS = [
    ['slides', 'quiz'], ['slides', 'interactive'], ['slides', 'pbl'],
    ['slides', 'quiz', 'interactive'], ['slides', 'quiz', 'pbl'],
    ['slides', 'interactive', 'pbl'], ['slides', 'quiz', 'interactive', 'pbl'],
]
OPENERS = [
    '这节课从一件同时期的器物或一幅画切入，再听音乐——先看见那个世界，再听见它的声音。',
    '这节课先问"它为什么长成这样"，再回到声音里找答案。',
    '这节课不背年代，只解决一个问题：这个声音属于哪个世界。',
    '这节课把作品放回它的年代，再让学生自己判断：今天的我们为什么还听它。',
    '这节课把「听感」「谱面」「时代」三条线索分开记录，最后看它们能不能对上。',
    '这节课允许得出不同结论，但每个结论都要能指回你听到的具体音乐片段或一条可核实的史实。',
]
GUARD = ('史实必须准确：时代背景、体裁源流、同时期中西方对照要讲清楚，这是本课"文化理解"素养的主要落点；'
         '具体年份、人物生卒、作品编号若不能确认，写成"约"或标注"待核"，不得编造；'
         '谱面未标注的调性、曲式与和声结论只能写成推测；'
         '不要把鉴赏课上成单纯的演奏训练，也不要把音乐史讲成年代背诵——'
         '每一个历史信息都要能回答"所以这段音乐为什么这样写"。')


def pick(seq, key):
    h = int(hashlib.sha256(key.encode('utf-8')).hexdigest()[:16], 16)
    return seq[h % len(seq)]


def build_goal(score_id, p, fallback_title, salt=0):
    title = title_of(p, fallback_title)
    facts = evidence_lines(p)
    tags = tags_for(p, title)

    # 先用整体 hash 选一个母题，再优先把该曲最突出的标签对应的母题挑出来，
    # 使「针对性」由真实谱面决定，而不是纯随机。
    seed = score_id + '|' + str(salt)
    h = int(hashlib.sha256(seed.encode('utf-8')).hexdigest()[:16], 16)
    strong_tags = [t for t in tags if t not in FALLBACK_TAGS]
    matching = [t for t in THEMES if t['tag'] in strong_tags] if strong_tags else []
    if not matching:
        matching = [t for t in THEMES if t['tag'] in FALLBACK_TAGS]
    weighted = []
    for t in matching:
        weighted += [t] * (1 + min(3, (strong_tags or FALLBACK_TAGS).count(t['tag'])))
    pool = weighted or THEMES
    theme = pool[h % len(pool)]

    role = pick(ROLES, seed + '|role')
    product = pick(PRODUCTS, seed + '|product')
    stage_key, level, stage_word = stage_for_score(p, seed)
    duration = duration_for_stage(stage_key, seed)
    opener = pick(OPENERS, seed + '|opener')

    # 2026-12-04：补三层——大单元定位、史脉与文化理解、翻转课堂结构。
    # 原来 36 个母题全部围绕谱面证据，加上 OPENERS/GUARD 主动禁史，
    # 结果每节课都在讲"谱子上发生了什么"，学生听不到作品与时代的关系。
    era = era_for(title, p)
    chain = era['unit_chain']
    k = h % len(chain)
    lesson_no = k + 1
    before = ('「' + chain[k - 1] + '」') if k > 0 else '无（本课是单元起始课）'
    after = ('「' + chain[k + 1] + '」') if k + 1 < len(chain) else '单元总结与展演'
    flip = FLIP.get(stage_key, FLIP['junior'])

    # 2026-12-03：谱面数字只留给教师备课核验，绝不进 goal 正文。
    facts_text = '；'.join(facts)
    goal = (
        '为《%s》设计一节 %d 分钟的%s音乐课，学生是%s，课堂身份是%s。'
        '%s'
        '本课是大单元《%s》的第 %d 课时（共 %d 课时），单元大概念是「%s」。'
        '【单元位置】单元总问题：「%s？」本课承担：%s。前一课时：%s；后一课时：%s。'
        '【史脉与文化理解】%s（%s）：%s 同一时期的中国：%s 中西对照：%s 本课的文化理解落点是：%s'
        '【翻转课堂】课前：%s 课中：先用 5 分钟处理课前任务单里的典型问题（不是重讲一遍），再进入核心探究。'
        '课后：%s'
        '【核心探究】驱动问题：「%s？」路径：%s'
        '课堂产出是%s。评价重点：%s；同时要看学生能否把作品放回它的时代，'
        '说清"它为什么是这个样子"，而不是只会描述它听起来怎样。'
        '%s'
        '请据此安排完整聆听、片段对比、讨论与展示，并加入能控制本曲真实播放的互动活动。'
        '【给模型写逐字稿的硬约束】面向学生要讲三样东西：听到的音乐、它诞生的时代、'
        '以及这两者为什么对得上；讲史实要落到可核对的点（时代、场合、体裁、同时期的中国），'
        '不确定就明说"这一点待核"，绝不编造。'
        '严禁把小节号、音符数、速度值、MIDI音域、声部编号等技术数字写进任何教师或学生逐字稿。'
        '【教师备课核验数据，仅备查，不进逐字稿】%s'
        % (title, duration, stage_word, level, role,
           opener,
           era['unit_title'], lesson_no, len(chain), era['unit_idea'],
           era['unit_q'], era['unit_slice'], before, after,
           era['name'], era['span'], era['west'], era['cn'], era['bridge'], era['culture'],
           flip['pre'], flip['post'],
           theme['q'], theme['chain'], product,
           theme['assess'], GUARD, facts_text)
    )
    return goal[:2600], dict(theme=theme['name'], role=role, product=product,
                             schoolStage=stage_key, level=level,
                             duration=duration,
                             era=era['name'], unit=era['unit_title'],
                             features=pick(FEATURE_SETS, seed + '|features'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--show', type=int, default=0)
    ap.add_argument('--dry-run', action='store_true', help='只打印，不写文件')
    ap.add_argument('--out', default='', help='输出到指定 jsonl（默认 goals.jsonl）')
    args = ap.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    rows = get(BASE + '/api/scores', timeout=60)
    rows = rows if isinstance(rows, list) else rows.get('scores', rows.get('items', []))
    candidates = [r for r in rows if r.get('ready') and re_full_id(r.get('id'))]
    if args.limit:
        candidates = candidates[:args.limit]
    print('待处理曲谱：%d 首' % len(candidates), flush=True)

    def fetch(r):
        last = None
        for attempt in range(3):
            try:
                p = get(BASE + '/api/scores/' + r['id'] + '/profile', timeout=180)
                # 服务端对无法生成档案的作品返回 {'error': ...}，不是 profile
                if not isinstance(p, dict) or 'measureCount' not in p:
                    last = str(p)[:120] if isinstance(p, dict) else '响应格式异常'
                    break
                return r, p, None
            except Exception as e:
                last = str(e)
                time.sleep(0.8 * (attempt + 1))
        return r, None, last

    profiles = {}
    failed = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        for i, (r, p, err) in enumerate(pool.map(fetch, candidates), 1):
            if p is None:
                failed += 1
                if failed <= 5:
                    print('  跳过 %s：%s' % (r.get('title', '')[:24], err), flush=True)
                continue
            profiles[r['id']] = (r, p)
            if i % 200 == 0:
                print('  已读取 %d / %d' % (i, len(candidates)), flush=True)
    print('可用 profile：%d，失败/跳过：%d' % (len(profiles), failed), flush=True)

    seen = {}
    records = []
    collisions = 0
    for idx, (sid, (r, p)) in enumerate(sorted(profiles.items(), key=lambda kv: kv[0])):
        for salt in range(12):
            goal, meta = build_goal(sid, p, r.get('title'), salt)
            digest = hashlib.sha256(goal.encode('utf-8')).hexdigest()
            if digest not in seen:
                seen[digest] = sid
                break
            collisions += 1
        else:
            print('  警告：%s 多次碰撞' % sid[:12], flush=True)
        records.append(dict(scoreId=sid, title=title_of(p, r.get('title')),
                            goal=goal, goalHash=digest, **meta))

    if args.dry_run:
        print('（dry-run：不写文件）', flush=True)
    else:
        target = (ROOT / args.out) if args.out else GOALS
        tmp = target.with_suffix('.jsonl.tmp')
        with tmp.open('w', encoding='utf-8') as f:
            for rec in records:
                f.write(json.dumps(rec, ensure_ascii=False) + '\n')
        tmp.replace(target)

    unique = len({x['goalHash'] for x in records})
    print('\n生成完成：%d 条，去重后 %d 条，碰撞重试 %d 次' % (len(records), unique, collisions), flush=True)
    print('输出：%s' % GOALS, flush=True)
    themes = {}
    for x in records:
        themes[x['theme']] = themes.get(x['theme'], 0) + 1
    print('用到 %d 个教学母题，最多的五个：%s' % (len(themes), sorted(themes.items(), key=lambda kv: -kv[1])[:5]), flush=True)

    for rec in records[:args.show]:
        print('\n--- %s | %s | %s %d分钟 ---' % (rec['title'], rec['theme'], rec['level'], rec['duration']))
        print(rec['goal'])
    if unique != len(records):
        print('错误：仍有重复 goal', file=sys.stderr)
        return 1
    return 0


def re_full_id(value):
    import re
    return bool(re.fullmatch(r'[a-f0-9]{64}', str(value or '')))


if __name__ == '__main__':
    sys.exit(main())

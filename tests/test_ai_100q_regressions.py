"""100 问全量复跑（2026-11-25）抓到的确定性路由 bug 回归。

背景：这四条在真实浏览器全量跑中稳定 FAIL（首跑 + 复跑都失败），且用 fast_plan
真实代码可复现（不依赖模型），属于规则层吞子句 / 误判，必须确定性根治。
"""
import unittest
from unittest.mock import patch
from ai_workspace import fast_plan, locate_request

CTX = {
    'currentId': 'zhisu-id',
    'measure': 1,
    'measureCount': 86,
    'parts': [{'value': 'all', 'name': '全部乐器'}, {'value': 'P1-1', 'name': '钢琴'},
              {'value': 'P10', 'name': '鼓组'}],
    'settings': {'tempo': 80, 'metronome': False, 'instrument': '音乐会钢琴', 'arrangement': 'original'},
    'view': 'engraved',
    'scores': [{'id': 'zhisu-id', 'title': '知足', 'ready': True}],
}

def plan(text, ctx=None):
    return fast_plan({'messages': [{'role': 'user', 'content': text}],
                      'context': dict(ctx or CTX)})

class HundredQuestionsRoutingTest(unittest.TestCase):
    def test_14_pause_then_replay_keeps_play(self):
        """「先暂停，然后回到第 1 小节重新播放」——句首『暂停』不得吞掉句尾『重新播放』。"""
        r = plan('先暂停，然后回到第 1 小节重新播放。')
        self.assertIsNotNone(r, '应被规则通道完整处理，不该甩给模型')
        types = [a['type'] for a in r['actions']]
        self.assertIn('seek_measure', types)
        self.assertIn('play', types)

    def test_24_chord_analysis_plus_view_switch_not_swallowed(self):
        """「分析当前小节和弦，然后切到音轨视图」——chords 分支不得吞掉 view:daw。"""
        r = plan('先分析当前小节的和弦，然后切到音轨视图看看分层。')
        # 要么整句交模型（None，但那会误判，见 #59），要么完整给出 chords + view
        if r is not None:
            types = [a['type'] for a in r['actions']]
            self.assertIn('chords', types)
            self.assertIn('view', types)
            self.assertIn('daw', [a['value'] for a in r['actions'] if a['type'] == 'view'])

    def test_29_drum_locate_beats_question_fallthrough(self):
        """「通鼓最早从哪一小节进来？带我去那里」——定位请求优先于疑问句 fallthrough。"""
        text = '《知足》里通鼓最早从哪一小节进来？带我去那里。'
        self.assertEqual(locate_request(text), ('通鼓', False))
        with patch('ai_catalog.locate', return_value={'measure': 72, 'label': '中低音通鼓',
                                                      'partId': 'P10', 'kind': 'drum'}):
            r = plan(text)
        self.assertIsNotNone(r, '定位请求不该被疑问句 fallthrough 甩给模型')
        self.assertIn('seek_measure', [a['type'] for a in r['actions']])

    def test_59_ordered_view_switch_takes_last(self):
        """「先切简谱，再切五线谱，最后切到音轨视图」——有顺序副词时取最后的视图，不当成二选一。"""
        r = plan('先切简谱，再切五线谱，最后切到音轨视图。')
        self.assertIsNotNone(r, '有明确顺序的切换不该交模型误判成二选一')
        views = [a['value'] for a in r['actions'] if a['type'] == 'view']
        self.assertEqual(views, ['daw'], '应只执行最后指定的音轨视图')

    def test_unordered_view_conflict_still_defers(self):
        """无顺序的二选一冲突（「切到简谱，可是我要按五线谱的音高来读」）仍交模型。"""
        r = plan('切到简谱，可是我要按五线谱的音高来读。')
        self.assertIsNone(r)

if __name__ == '__main__':
    unittest.main()

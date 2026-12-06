import { localDate, newLesson } from '../../src/study.js';
import { LOCAL_PROFILE, newEntity, upgradeWorkspace } from '../../src/library.js';

const VIDEO = 'https://www.bilibili.com/video/BV1CAxaeHEeH/';

function sampleLesson(id, title, part, minutes, notes = '') {
  return newLesson({ id, title, video: `${VIDEO}?p=${part}`, minutes, notes });
}

export function sampleWorkspace(now = new Date()) {
  const today = localDate(now);
  const functions = sampleLesson(
    'sample-functions', '函数的概念', 2, 66,
    '设数集 D 为定义域。对任意 x∈D，按对应法则 f 都有唯一确定的 y 与之对应。定义域、对应法则和值域是理解函数的要点。两个函数相同，需要定义域相同且对应法则相同。求根式定义域时，要使偶次根号下的式子非负。'
  );
  functions.completedOn = localDate(now, -1);
  functions.review = { stage: 0, dueOn: today };
  functions.questions = [{
    id: 'sample-domain',
    prompt: '求函数 $f(x)=\\sqrt{x-2}$ 的定义域。',
    answer: '$[2,+\\infty)$。',
    explanation: '实数范围内，平方根的被开方数须满足 $x-2\\ge 0$。解得 $x\\ge 2$，因此定义域为 $[2,+\\infty)$。',
    result: 'again',
    source: 'sample',
  }];

  return {
    activeCourseId: 'sample-calculus',
    courses: [{
      id: 'sample-calculus',
      title: '高等数学',
      sample: true,
      chapters: [
        {
          id: 'sample-limits',
          title: '函数与极限',
          lessons: [
            functions,
            sampleLesson('sample-sequences', '数列的极限', 4, 52,
              '当 n 趋于无穷大时，如果数列的项与某个常数 A 的距离可以任意小，就称 A 为这个数列的极限。对任意 ε>0，都存在正整数 N，使得当 n>N 时有 |aₙ−A|<ε。例：aₙ=1/n 的极限为 0。'),
            sampleLesson('sample-function-limit', '函数极限的定义', 6, 57),
            sampleLesson('sample-limit-rules', '极限的运算法则', 9, 44),
          ],
        },
        {
          id: 'sample-derivatives',
          title: '导数与微分',
          lessons: [
            sampleLesson('sample-derivative', '导数的定义', 16, 47),
            sampleLesson('sample-derivative-geometry', '导数的几何意义', 17, 13),
            sampleLesson('sample-derivative-rules', '基本求导公式', 19, null),
          ],
        },
      ],
    }],
  };
}

function examples(today) {
  const create = (type, values) => newEntity(type, values, today);
  return {
    cards: [
      create('cards', { subject: '高等数学', tags: ['示例', '极限'], front: '数列 $a_n=1/n$ 的极限是多少？', back: '极限为 $0$。取 $N≥1/ε$，当 $n>N$ 时便有 $1/n<ε$。' }),
      create('cards', { subject: '英语', tags: ['示例', '词汇'], front: 'allocate', back: '分配，拨出。\n\n*Allocate time for deliberate practice.*' }),
      create('cards', { subject: '编程', tags: ['示例', 'JavaScript'], front: 'JavaScript 的 `map` 返回什么？', back: '返回一个新数组，包含回调函数对原数组各项的计算结果。' }),
    ],
    notes: [
      create('notes', { subject: '高等数学', tags: ['示例', '极限'], title: '数列极限的定义', body: '## 定义\n\n对任意 ε > 0，存在正整数 N，使得 n > N 时，都有 |aₙ − A| < ε。\n\n## 自测\n\n- 能举出一个收敛数列吗？\n- N 的取值依赖于什么？' }),
    ],
    questions: [
      create('questions', { subject: '高等数学', tags: ['示例', '极限'], prompt: '求数列 $a_n=1/n$ 的极限。', answer: '$0$', hint: '给定 $ε>0$，试着找到一个正整数 $N$，让 $n>N$ 时 $1/n<ε$。', explanation: '令 $N=\\lceil1/ε\\rceil$。若 $n>N$，则 $0<1/n<ε$，因此极限为 $0$。' }),
    ],
    tasks: [],
  };
}

export function legacyExampleWorkspace(now = new Date()) {
  return { ...upgradeWorkspace(sampleWorkspace(now), LOCAL_PROFILE), ...examples(localDate(now)) };
}

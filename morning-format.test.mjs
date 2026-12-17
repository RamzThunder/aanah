// 아침자료함 보기용 화면 글 모양 규칙 테스트(DOM 없이).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioPartOfFile, cells, direction, drinkView, isEmptySchedule, mealView, rowsAndNotes, scrollTarget, stockView, viewEntries, weekRow, FORMAT_HINTS, AUDIO_PARTS } from './morning-format.mjs';
import { AUDIO_PARTS as SERVER_PARTS, SECTION_KEYS } from './functions/api/_morning.js';

test('음성 파일 이름에서 번호를 찾는다', () => {
  assert.deepEqual(AUDIO_PARTS, SERVER_PARTS, '화면과 서버 번호가 같다');
  assert.equal(audioPartOfFile('01-title.mp3'), 1);
  assert.equal(audioPartOfFile('10-cheer.mp3'), 10);
  assert.equal(audioPartOfFile('/x/y/07_week.mp3'), 7);
  assert.equal(audioPartOfFile('weather.mp3'), 2);
  assert.equal(audioPartOfFile('11-extra.mp3'), null);
  assert.equal(audioPartOfFile('briefing.mp3'), null);
  for (const key of Object.keys(FORMAT_HINTS)) assert.ok(SECTION_KEYS.includes(key), key);
});

test('「|」로 나눈 줄은 표, 아닌 줄과 ※ 줄은 주석', () => {
  assert.deepEqual(cells('1교시 | 08:40 | 국어 | 3-2'), ['1교시', '08:40', '국어', '3-2']);
  assert.equal(cells('바뀐 수업 없음'), null);
  assert.deepEqual(rowsAndNotes('1교시 | 08:40 | 국어 | 3-2\n\n※ 4교시 비어 있음\n바뀐 수업 없음'), {
    rows: [['1교시', '08:40', '국어', '3-2']], notes: ['4교시 비어 있음', '바뀐 수업 없음'] });
});

test('증시 타일과 등락 색', () => {
  assert.equal(direction('+0.8%'), 'up');
  assert.equal(direction('▼ 12.3'), 'down');
  assert.equal(direction('−1.2%'), 'down');
  assert.equal(direction('보합'), 'flat');
  const v = stockView('코스피 | 2,950.12 | +0.8%\n코스닥 | 850.1 | -0.3%\n외국인 매수에 반도체가 끌어올림');
  assert.deepEqual(v.tiles.map(t => [t.name, t.dir]), [['코스피', 'up'], ['코스닥', 'down']]);
  assert.deepEqual(v.notes, ['외국인 매수에 반도체가 끌어올림']);
});

test('앞으로 7일: 마감 표시와 D-day를 떼어 낸다', () => {
  assert.deepEqual(weekRow('12/19(금) | 향상도 검사 결과 제출 [마감] D-2'), { date: '12/19(금)', text: '향상도 검사 결과 제출', deadline: true, dday: 'D-2' });
  assert.deepEqual(weekRow('12/24(수) | 방학식'), { date: '12/24(수)', text: '방학식', deadline: false, dday: '' });
});

test('점심·한 잔·일정', () => {
  assert.deepEqual(mealView('현미밥\n돈가스, 양배추샐러드\n812kcal'), { menu: '현미밥 · 돈가스, 양배추샐러드', kcal: '812kcal' });
  assert.deepEqual(drinkView('위타드 잉글리시 로즈\n유산균 챙기셨나요?'), { name: '위타드 잉글리시 로즈', more: [], probiotic: ['유산균 챙기셨나요?'] });
  assert.equal(isEmptySchedule('없음'), true);
  assert.equal(isEmptySchedule('오늘 일정 없음'), true);
  assert.equal(isEmptySchedule('15:00 | 교과협의회'), false);
});

test('보기용 자료: 수합 칸은 듀 수합본만, 담당 칸은 담당 자료만', () => {
  const data = {
    sections: [{ key: 'weather', writers: ['pik', 'mu', 'ttat', 'du'], gather: 'du' }, { key: 'sched', writers: ['mu'], gather: null }, { key: 'etc', writers: ['du', 'mu', 'ttat', 'pik', 'gem'], gather: null }],
    entries: [{ section: 'weather', author: 'pik', body: '원자료' }, { section: 'weather', author: 'du', body: '수합' }, { section: 'sched', author: 'mu', body: '일정' }, { section: 'etc', author: 'ttat', body: '메모' }],
  };
  assert.deepEqual(viewEntries(data, 'weather').map(e => e.body), ['수합']);
  assert.deepEqual(viewEntries(data, 'sched').map(e => e.body), ['일정']);
  assert.deepEqual(viewEntries(data, 'etc').map(e => e.body), ['메모']);
});

test('스크롤 위치: 칸 위쪽이 재생바 아래 12px', () => {
  assert.equal(scrollTarget(500, 1000, 96), 1392);
  assert.equal(scrollTarget(500, 1000, 296), 1192, 'PiP 자리를 켜면 재생바가 내려간 만큼');
  assert.equal(scrollTarget(10, 0, 96), 0);
});

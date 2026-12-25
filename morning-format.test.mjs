// 아침자료함 보기용 화면 글 모양 규칙 테스트(DOM 없이).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioPartOfFile, cells, classView, contentLines, ddayOf, direction, drinkView, isEmptySchedule, leadLine, mealView, newsView, rowsAndNotes, schedView, scrollTarget, stockView, viewEntries, weatherView, weekRow, weekView, FORMAT_HINTS, AUDIO_PARTS } from './morning-format.mjs';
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
  assert.deepEqual(mealView('현미밥\n돈가스, 양배추샐러드\n812kcal'), { menu: '현미밥 · 돈가스, 양배추샐러드', kcal: '812kcal', notes: [] });
  assert.deepEqual(drinkView('위타드 잉글리시 로즈\n유산균 챙기셨나요?'), { name: '위타드 잉글리시 로즈', more: [], probiotic: ['유산균 챙기셨나요?'] });
  assert.equal(isEmptySchedule('없음'), true);
  assert.equal(isEmptySchedule('오늘 일정 없음'), true);
  assert.equal(isEmptySchedule('15:00 | 교과협의회'), false);
});

test('보기용 자료: 수합 칸은 듀 수합본만, 담당 칸은 담당 자료만', () => {
  const data = {
    sections: [{ key: 'weather', writers: ['pik', 'mu', 'ttat', 'du'], gather: 'du' }, { key: 'sched', writers: ['mu'], gather: null }, { key: 'etc', writers: ['du', 'mu', 'ttat', 'pik', 'gem', 'bird'], gather: null }],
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

// 2026-12-17 뮤 2차 요청: 「|」 없이 줄글로 써도 원래 모닝브리핑처럼 구조화. 아래는 12/17 저녁 실제 자료 모양.
test('줄글 날씨 → 큰 온도, 상태, 옷차림', () => {
  const v = weatherView("내일 12/18(금) 대구는 오늘보다 쌀쌀해요. 최저 0~2℃, 최고 6~8℃로 자료마다 조금 달라요. 비 소식은 없고 구름이 좀 끼는 날이에요. 초미세먼지 예보가 '나쁨'이라 마스크 챙기면 좋고, 아침엔 바람 막는 겉옷 꼭 입고 나가요.");
  assert.equal(v.temp, '최저 0~2° · 최고 6~8°');
  assert.deepEqual(v.state, ['대구는 오늘보다 쌀쌀해요.', '비 소식은 없고 구름이 좀 끼는 날이에요.']);
  assert.equal(v.wear.length, 1);
  assert.deepEqual(weatherView('-3° ~ 7°\n맑음\n두꺼운 패딩'), { temp: '-3° ~ 7°', state: ['맑음'], wear: ['두꺼운 패딩'], notes: [] });
  assert.equal(weatherView('아침 -2도, 낮 9도까지 올라요.').temp, '-2° ~ 9°');
});

test('줄글 한 잔 → 차 이름 크게, 유산균 배지', () => {
  const v = drinkView('1교시가 비니까 출근해서 포트넘 앤 메이슨 로열 블렌드에 우유 조금 어때요. 그 전에 유산균부터 챙기기!');
  assert.equal(v.name, '포트넘 앤 메이슨 로열 블렌드');
  assert.deepEqual(v.probiotic, ['그 전에 유산균부터 챙기기!']);
});

test('줄글 수업 → 교시·시각 행, 나머지는 주석', () => {
  const v = classView('내일 12/18(금) 수업은 세 시간이에요. 2교시 09:35 3-2, 3교시 10:30 3-10, 점심 12:15 급식지도, 5교시 13:00 3-12. 교체 수업 표시는 없어요.');
  assert.deepEqual(v.rows, [['2교시', '09:35', '3-2'], ['3교시', '10:30', '3-10'], ['점심', '12:15', '급식지도'], ['5교시', '13:00', '3-12']]);
  assert.deepEqual(v.notes, ['수업은 세 시간이에요.', '교체 수업 표시는 없어요.']);
  assert.deepEqual(classView('2교시 | 09:35 | 국어 | 3-2\n※ 4교시 빔').rows, [['2교시', '09:35', '국어', '3-2']]);
});

test('줄글 점심 → 메뉴 한 문단, 칼로리 따로', () => {
  assert.deepEqual(mealView('내일 점심은 후리카게주먹밥, 우동, 깍두기, 골드파인애플이에요 (944.5kcal). 금요일은 급식지도 있는 날이에요.'),
    { menu: '후리카게주먹밥 · 우동 · 깍두기 · 골드파인애플', kcal: '944.5kcal', notes: ['금요일은 급식지도 있는 날이에요.'] });
});

test('일정: 「- 12:00 …」·「아침: …」 줄도 행, 제목 줄은 빼고 시각 순서', () => {
  const v = schedView('내일(12/18) 일정·마감\n- 19:00 저녁 약속\n- 아침: 결재\n- 12:00 서류 수령');
  assert.deepEqual(v.rows, [['12:00', '서류 수령'], ['아침', '결재'], ['19:00', '저녁 약속']]);
  assert.deepEqual(v.notes, []);
});

test('앞으로 7일: 날짜 줄과 D-day 셈', () => {
  assert.equal(ddayOf('12/22(월)', '2026-12-18'), 'D-4');
  assert.equal(ddayOf('1/2', '2026-12-30'), 'D-3');
  assert.equal(ddayOf('12/18', '2026-12-18'), 'D-day');
  assert.deepEqual(weekView('12/22(화) 결과표 제출 [마감]\n- 12/24 기준표 회수', '2026-12-18'),
    [{ date: '12/22(화)', text: '결과표 제출', deadline: true, dday: 'D-4' }, { date: '12/24', text: '기준표 회수', deadline: false, dday: 'D-6' }]);
  assert.equal(weekRow('12/19(금) | 공문 [마감] D-1', '2026-12-17').dday, 'D-1', '쓴 D-day가 있으면 그대로');
});

test('줄글 증시 → 지수 타일 넷, 나머지 지수 한 줄, 첫 문장은 해석', () => {
  const v = stockView('어제 12/17 국장은 크게 올랐어요. 코스피 5,153.66(+2.26%)로 5,100선을 되찾았고, 코스닥은 743.46(+1.49%)이에요. 원/달러는 1,345원 안팎이에요. 미장은 S&P 500 +1.17%, 나스닥 +1.48%, 다우 -0.43%였어요.');
  assert.deepEqual(v.tiles.map(t => [t.name, t.value, t.change, t.dir]), [['코스피', '5,153.66', '+2.26%', 'up'], ['코스닥', '743.46', '+1.49%', 'up'], ['원/달러', '1,345원', '', 'flat'], ['S&P 500', '', '+1.17%', 'up']]);
  assert.deepEqual(v.more.map(t => [t.name, t.dir]), [['나스닥', 'up'], ['다우', 'down']]);
  assert.equal(v.notes[0], '국장은 크게 올랐어요.');
});

test('줄글 시사 → 「하나, 둘, 셋, 그 밖에」 항목과 갈래', () => {
  const v = newsView('어제 시사 세 가지예요. 하나, 국가교육위원회가 AI 시대 교육·평가 토론회를 열었어요. 둘, 우리은행 제휴 시스템 해킹으로 개인정보가 유출됐어요. 셋, 대한항공이 아시아나 인수를 마치고 통합 출범했어요. 그 밖에 한은은 금리 인하에 신중하다는 입장이에요.');
  assert.deepEqual(v.items.map(i => i.kind), ['교육', '사회', '산업', '경제']);
  assert.equal(v.items[1].text, '우리은행 제휴 시스템 해킹으로 개인정보가 유출됐어요.');
  assert.deepEqual(newsView('교육 | 토론회').items, [{ kind: '교육', text: '토론회' }]);
});

test('보기용에서 출처·기준·서명 줄과 요약 제목 줄을 뺀다', () => {
  assert.deepEqual(contentLines('맑음\n출처: 기상청\n(기준 05:50)\n— 뮤'), ['맑음']);
  assert.equal(leadLine('12/18(금) 핵심 요약\n• 날씨: 대구 최저 0~2℃, 비 소식 없음. 마스크 챙기기'), '대구 최저 0~2℃, 비 소식 없음.');
});

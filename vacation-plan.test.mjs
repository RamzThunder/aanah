import "./tools/vacation-hwpx.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./tools/vacation-plan.html", import.meta.url), "utf8");
const script = html.split("<script>")[1].split("</script>")[0];
const setup = new Function("document", "localStorage", "window",
  script.slice(0, script.indexOf('$("generateBtn").addEventListener')) +
  script.slice(script.indexOf("    function currentRowsForDownload("), script.indexOf('    onClick("downloadCsvBtn"')) +
  script.slice(script.indexOf("    function driveBuild()"), script.indexOf("    function setupDriveSync()")) +
  "\nreturn { downloadTable, unzipEntries, exclusionRows, readStaff, classifyStaff, applyStaffModes, removeFebruaryConflicts, combinedPeriods, planDays, splitExclusionsFor, combinedRotation, vacationCountsByName, exportPayload, currentRowsForDownload, renderMainTable, clearVacationRotation, loadAssignmentsSnapshot, loadPinnedAssignments, initialRotation, regenerateTeachers, loadSavedSettings, januarySettings, saveJanuarySettings, renderRoster, driveBuild, driveApply };");

const staff = ["가", "나", "다", "라"].map((name, i) => ({ name, no: i + 1 }));
const summer = {
  nextNo: 1, nextName: "가", nextQueue: ["가", "라", "다", "나"],
  assignments: { "2026-7-20": { 0: staff[0], 1: staff[2] } }
};
function planner(records = { summer }, value = "3") {
  return setup({ getElementById: () => ({ value }) },
    { getItem: key => key === "vacationPlanRecords" ? JSON.stringify(records) : null });
}
const names = people => people.map(person => person.name);

test("미배정자와 기배정자 모두 입력한 3번부터 명렬 순서대로 순환한다", () => {
  const { queue } = planner().initialRotation(staff, "winter");
  assert.deepEqual(names(queue), ["라", "나", "다", "가"]);
});

test("전출자는 건너뛰고 새 교사도 미배정자로 포함한다", () => {
  const changed = [...staff.slice(0, 3), { name: "마", no: 4 }];
  assert.deepEqual(names(planner().initialRotation(changed, "winter").queue), ["마", "나", "다", "가"]);
});

test("고정 근무를 유지하고 오전 제외자는 오후에 먼저 배정한다", () => {
  const { initialRotation, regenerateTeachers } = planner();
  const { queue } = initialRotation(staff, "winter");
  const key = "2026-12-14";
  const unavailable = new Map([[key, new Map([["라", new Set(["am"])]])]]);
  const result = regenerateTeachers(queue, unavailable, 2, new Date(2026,11,14), new Date(2026,11,15),
    new Set(), new Map([[key, [staff[2]]]]), new Map([[key, new Set([0])]]));
  assert.deepEqual(names(result.assignments.get(key)), ["다", "라"]);
  assert.deepEqual(names(result.assignments.get("2026-12-15")), ["나", "가"]);
});

test("학기말에는 다음 번호가 없어도 겨울 배정 기록을 우선한다", () => {
  const winter = { assignments: { day: { 0: "라", 1: "나" } } };
  const { queue } = planner({ summer, winter }).initialRotation(staff, "endterm");
  assert.deepEqual(names(queue), ["다", "가", "라", "나"]);
});

test("이전 방학 기록이 없으면 지정 번호부터 시작한다", () => {
  assert.deepEqual(names(planner({}).initialRotation(staff, "winter").queue), ["다", "라", "가", "나"]);
});

test("첫날 근무가 불가능한 미배정자는 다음 날 기배정자보다 먼저 배정한다", () => {
  const { initialRotation, regenerateTeachers } = planner();
  const { queue } = initialRotation(staff, "winter");
  const unavailable = new Map([["2026-12-14", new Map([["라", new Set(["all"])]])]]);
  const result = regenerateTeachers(queue, unavailable, 1, new Date(2026,11,14), new Date(2026,11,16),
    new Set(), new Map(), new Map());
  assert.deepEqual(names([...result.assignments.values()].flat()), ["나", "라", "다"]);
});

test("시작 번호를 2번으로 바꾸면 저장된 대기 순서보다 2번이 우선한다", () => {
  const { queue } = planner({ summer }, "2").initialRotation(staff, "winter");
  assert.deepEqual(names(queue), ["나", "라", "다", "가"]);
});

test("기존 이어받기 설정이 꺼져 있어도 28번부터 여름 미근무자를 먼저 배정한다", () => {
  const roster = [3, 27, 28, 29, 30, 31, 32, 33, 34].map(no => ({ no, name: String(no) }));
  const saved = {
    vacationPlanSettings: { vacationType: "winter", startNo: "28", continueFromPrevious: false },
    vacationPlanRecords: { summer: {
      nextNo: 3, nextName: "3", assignments: { day: { 0: { name: "30" }, 1: { name: "32" } } }
    } }
  };
  const inputs = {};
  const app = setup({ getElementById: id => inputs[id] ??= {} },
    { getItem: key => JSON.stringify(saved[key]) });
  app.loadSavedSettings();
  const { queue, startText } = app.initialRotation(roster, inputs.vacationType.value);
  assert.match(startText, /시작 순번 28번/);
  const result = app.regenerateTeachers(queue, new Map(), 1, new Date(2026,11,14), new Date(2026,11,24),
    new Set(), new Map(), new Map());
  assert.deepEqual([...result.assignments.values()].flat().map(person => person.no),
    [28, 29, 31, 33, 34, 3, 27, 30, 32]);
});

function januarySchedule(priority, { end = 6, start = new Date(2027, 0, 4), perDay = 1,
  unavailable = new Map(), fixed = new Map(), pinned = new Map() } = {}) {
  const { initialRotation, regenerateTeachers } = planner();
  const { queue, previousCounts } = initialRotation(staff, "winter");
  const result = regenerateTeachers(queue, unavailable, perDay, start, new Date(2027, 0, end),
    new Set(), fixed, pinned, new Set(priority), previousCounts);
  return names([...result.assignments.values()].flat());
}

test("1월 우선은 여름 미근무자부터 적용하고 한 바퀴 안에 중복 배정하지 않는다", () => {
  assert.deepEqual(januarySchedule(["나", "가"], { end: 7 }), ["나", "라", "가", "다"]);
  assert.deepEqual(januarySchedule(["가"], { end: 5 }), ["라", "나"]);
  assert.deepEqual(januarySchedule(["라", "나"]), ["라", "나", "다"]);
});

test("12월에는 같은 그룹의 일반 근무자가 먼저이고 1월에 우선 대상자가 온다", () => {
  assert.deepEqual(januarySchedule(["라"], { start: new Date(2026, 11, 31), end: 1 }), ["나", "라"]);
});

test("오전 제외자는 오후에, 이후 고정 근무자는 고정된 날에만 배정한다", () => {
  const unavailable = new Map([["2027-1-4", new Map([["나", new Set(["am"])]])]]);
  assert.deepEqual(januarySchedule(["나"], { perDay: 2, end: 4, unavailable }), ["라", "나"]);
  const fixed = new Map([["2027-1-5", [staff[3]]]]);
  const pinned = new Map([["2027-1-5", new Set([0])]]);
  assert.deepEqual(januarySchedule(["라"], { fixed, pinned }), ["나", "라", "다"]);
});

test("1월 선택은 검색과 드라이브 복원 후 유지하며 다른 해와 여름에는 적용하지 않는다", () => {
  const store = new Map();
  const app = setup({}, { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key) }, {});
  const january = year => app.januarySettings(new Date(year - 1, 11, 31), new Date(year, 1, 28), staff);
  const selected = january(2027);
  selected.names.add("나").add("라");
  app.saveJanuarySettings(selected);
  const saved = app.driveBuild();
  store.clear();
  app.driveApply(saved);
  assert.deepEqual([...january(2027).names], ["나", "라"]);
  assert.equal(january(2028).names.size, 0);
  const roster = app.renderRoster(staff, "라", new Map(), new Set(), "winter", january(2027));
  assert.match(roster, /data-jan-name="라"[^>]*checked/);
  assert.doesNotMatch(roster, /data-jan-name="나"/);
  const july = app.januarySettings(new Date(2027, 6, 1), new Date(2027, 6, 30), staff);
  assert.doesNotMatch(app.renderRoster(staff, "", new Map(), new Set(), "summer", july), /data-jan-name/);
});

function resetFixture() {
  const day = "2027-1-4";
  const summerDay = "2026-7-20";
  const winter = { start: day, end: day, assignments: { [day]: { 0: staff[1] } }, nextNo: 3 };
  const combined = { start: day, end: "2027-2-5", assignments: { [day]: { 0: staff[2] } },
    pinnedAssignments: { [day]: { 0: staff[2] } } };
  const records = { summer, winter, winter_endterm: combined };
  const dates = { [summerDay]: { 0: staff[0] }, [day]: { 0: staff[1] } };
  const input = { value: "winter" };
  const store = new Map();
  const app = setup({ getElementById: () => input }, {
    getItem: key => store.get(key), setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key)
  }, {});
  const data = { vacationRecords: records, assignmentsSnapshot: dates, pinnedAssignments: dates,
    januaryPriority: { 2027: ["나"] }, manualUnavailable: { 가: { [day]: ["am"] } },
    semesterExclusion: { winter: ["라"] }, swapHistory: { winter: [{ personA: "나" }] } };
  app.driveApply(data);
  const state = { vacationType: "winter", vacationStart: new Date(2027, 0, 4), vacationEnd: new Date(2027, 0, 4),
    teachersPerDay: 2, assignments: new Map([[day, [staff[1]]]]), pinnedSlots: new Map([[day, new Set([0])]]),
    nextStaff: staff[2], nextQueueNames: names(staff) };
  return { app, state, input, day, data, summerDay };
}

test("이번 방학 순번을 지우면 고정·저장 배정과 집계만 비워지고 다른 방학과 설정은 유지된다", () => {
  const { app, state, day, data, summerDay } = resetFixture();
  app.clearVacationRotation(state);
  assert.deepEqual(state.assignments.get(day), [null, null]);
  assert.equal(state.pinnedSlots.size, 0);
  assert.equal(state.nextStaff, null);
  assert.deepEqual(state.nextQueueNames, []);
  const saved = app.driveBuild();
  assert.equal(saved.vacationRecords.winter, undefined);
  assert.deepEqual(saved.vacationRecords.summer, summer);
  for (const key of ["manualUnavailable", "semesterExclusion", "januaryPriority", "swapHistory"]) {
    assert.deepEqual(saved[key], data[key]);
  }
  for (const key of ["assignmentsSnapshot", "pinnedAssignments"]) {
    assert.deepEqual(saved[key][summerDay], data[key][summerDay]);
  }
  assert.deepEqual(names(app.initialRotation(staff, "winter").queue), ["나", "라", "가", "다"]);
});

test("같은 날짜의 통합 방학 배정과 고정은 복원 후에도 유지되고 지운 겨울방학은 비어 있다", () => {
  const { app, state, day, input } = resetFixture();
  app.clearVacationRotation(state);
  app.driveApply(app.driveBuild());
  const args = [staff, state.vacationStart, state.vacationEnd, 2];
  assert.equal(app.loadAssignmentsSnapshot(...args).size, 0);
  assert.equal(app.loadPinnedAssignments(...args).pinnedSlots.size, 0);
  input.value = "winter_endterm";
  assert.equal(app.loadAssignmentsSnapshot(...args).get(day)[0].name, "다");
  assert.equal(app.loadPinnedAssignments(...args).assignments.get(day)[0].name, "다");
});

function joined({ roster = staff, priority = [], blocked = [], perDay = 1, pinned = new Map(),
  existing = new Map(), holidays = new Map(), end = 1, app = planner() } = {}) {
  const { queue, previousCounts } = app.initialRotation(roster, "winter_endterm");
  const unavailable = new Map(blocked.map(([day, name, slot]) => [day, new Map([[name, new Set([slot])]])]));
  return app.combinedRotation(queue, unavailable, perDay, new Date(2027, 0, 29), new Date(2027, 1, end),
    holidays, existing, pinned, new Set(priority), previousCounts);
}
const joinedNames = result => names([...result.assignments.values()].flat().filter(Boolean));

test("통합 대상자를 먼저 정한 뒤 1월 희망을 반영하고 여름 근무자는 후순위로 둔다", () => {
  assert.deepEqual(joinedNames(joined({ priority: ["나", "가"] })), ["나", "라"]);
  assert.deepEqual(joinedNames(joined({ priority: ["가"], end: 2 })), ["라", "나", "다"]);
  assert.deepEqual(joinedNames(joined({ priority: ["다"], end: 2 })), ["다", "라", "나"]);
});

test("2월이 불가능한 미근무자에게 1월 자리를 주고 다른 미근무자를 2월로 옮긴다", () => {
  const result = joined({ blocked: [["2027-2-1", "나", "all"]] });
  assert.deepEqual(joinedNames(result), ["나", "라"]);
  assert.equal(result.total, 2);
  assert.equal(result.vacant, 0);
});

test("통합 고정 근무와 공휴일, 오전 제외, 하루 중복 금지를 지킨다", () => {
  const result = joined({ perDay: 2, blocked: [["2027-1-29", "나", "am"]],
    holidays: new Map([["2027-2-2", "휴일"]]), end: 2,
    existing: new Map([["2027-2-1", [staff[3]]]]), pinned: new Map([["2027-2-1", new Set([0])]]) });
  assert.equal(result.total, 4);
  assert.equal(result.assignments.get("2027-2-1")[0].name, "라");
  assert.notEqual(result.assignments.get("2027-1-29")[0].name, "나");
  assert.equal(new Set(joinedNames(result)).size, 4);
  const scarce = joined({ roster: staff.slice(0, 1), perDay: 2 });
  assert.equal(scarce.vacant, 2);
  assert.equal(scarce.counts.get("가"), 2);
});

test("월별 출력의 계획표, CSV, 집계는 해당 월만 포함하고 통합표를 바꾸지 않는다", () => {
  const app = planner();
  const state = { ...joined(), staff, vacationStart: new Date(2027,0,29), vacationEnd: new Date(2027,1,1),
    activities: [], holidays: new Map(), teachersPerDay: 1 };
  const jan = app.exportPayload(state, "2027-1");
  const feb = app.exportPayload(state, "2027-2");
  assert.equal(jan.counts.get("나"), 0);
  assert.equal(feb.counts.get("나"), 1);
  assert.equal(app.currentRowsForDownload(feb).length, 2);
  assert.doesNotMatch(app.renderMainTable(feb), />1\/29</);
  assert.doesNotMatch(app.renderMainTable(jan), />2\/1</);
  assert.equal(app.exportPayload(state).assignments.size, 4);
  assert.deepEqual(joinedNames(state), ["라", "나"]);
});

test("월별 저장본과 통합표 근무 횟수를 중복 합산하지 않는다", () => {
  const app = planner({ summer, winter: summer, endterm: summer });
  const counts = app.vacationCountsByName(staff, joined().assignments, "winter_endterm");
  assert.deepEqual([...counts.get("가")], [["summer", 1]]);
});

test("통합 기간의 자리가 명렬보다 많아도 여름 포함 근무 횟수가 균등해진다", () => {
  const result = joined({ end: 5 });
  assert.equal(result.total, 6);
  assert.equal(result.vacant, 0);
  assert.deepEqual([...result.counts].map(([name, count]) => count + Number(["가", "다"].includes(name))), [2, 2, 2, 2]);
  assert.deepEqual(joinedNames(result), ["라", "나", "다", "가", "라", "나"]);
});

test("두 방학 사이의 평일과 예전 고정 근무는 건너뛰고 순번은 한 번만 돌린다", () => {
  const app = planner();
  const start = new Date(2027, 0, 29), end = new Date(2027, 1, 9);
  const periods = app.combinedPeriods(start, new Date(2027, 0, 31), new Date(2027, 1, 6), end);
  const { queue, previousCounts } = app.initialRotation(staff, "winter_endterm");
  const result = app.combinedRotation(queue, new Map(), 1, start, end, new Map(),
    new Map([["2027-2-2", [staff[0]]]]), new Map([["2027-2-2", new Set([0])]]), new Set(), previousCounts, periods);
  assert.equal(result.total, 3);
  assert.deepEqual(joinedNames(result), ["라", "나", "다"]);
  assert.equal(result.assignments.has("2027-2-2"), false);
  const state = { ...result, staff, vacationStart: start, vacationEnd: end, periods,
    activities: [{ start: new Date(2027,1,2), end: new Date(2027,1,3), title: "정상수업" }],
    holidays: new Map(), teachersPerDay: 1 };
  const output = app.exportPayload(state);
  assert.doesNotMatch(app.renderMainTable(output), /정상수업|>2\/[1-5]</);
  assert.deepEqual(app.currentRowsForDownload(output).slice(1).map(row => row[0]),
    ["1/29", "1/30", "1/31", "2/6", "2/7", "2/8", "2/9"]);
});

test("같은 달의 겨울·학기말 구분을 출력과 근무 제외일에 적용한다", () => {
  const app = setup({}, { getItem: key => key === "vacationPlanSemesterExclusion" ?
    JSON.stringify({ winter: ["가"], endterm: ["나"] }) : null });
  const feb = day => new Date(2027,1,day);
  const periods = app.combinedPeriods(new Date(2027,0,31), feb(2), feb(8), feb(9));
  const state = { staff, periods, assignments: new Map(), vacationStart: periods[0].start, vacationEnd: feb(9) };
  assert.deepEqual([...app.exportPayload(state, "winter").assignments.keys()], ["2027-1-31", "2027-2-1", "2027-2-2"]);
  assert.deepEqual([...app.exportPayload(state, "endterm").assignments.keys()], ["2027-2-8", "2027-2-9"]);
  assert.equal(app.exportPayload(state, "2027-2").days.length, 4);
  const excluded = app.splitExclusionsFor(periods);
  assert.equal(excluded.get("가").size, 3);
  assert.deepEqual([...excluded.get("나").keys()], ["2027-2-8", "2027-2-9"]);
});

test("겹치는 기간, 역순과 미입력은 거부하고 연속된 두 방학은 허용한다", () => {
  const app = planner();
  const day = n => new Date(2027, 0, n);
  assert.throws(() => app.combinedPeriods(day(1), day(4), day(4), day(5)));
  assert.throws(() => app.combinedPeriods(day(3), day(1), day(4), day(5)));
  assert.throws(() => app.combinedPeriods(day(1), null, day(4), day(5)));
  const periods = app.combinedPeriods(day(1), day(2), day(3), day(3));
  assert.equal(app.planDays({ periods }).length, 3);
});

test("통합 배정에서 여러 바퀴 돌아도 1월 우선 교사는 2월 오전·오후에 들어가지 않는다", () => {
  const result = joined({ priority: ["라", "나"], perDay: 2, end: 5 });
  assert.equal(result.vacant, 0);
  assert.deepEqual(names(result.assignments.get("2027-1-29")), ["라", "나"]);
  for (const [key, people] of result.assignments) {
    if (key.startsWith("2027-2-")) assert.deepEqual(names(people).sort(), ["가", "다"]);
  }
});

test("1월 자리가 부족해도 1월 우선 교사를 2월로 옮기지 않는다", () => {
  const limited = joined({ priority: ["라"], blocked: [["2027-2-1", "나", "all"]] });
  assert.deepEqual(joinedNames(limited), ["라", "다"]);
  const all = joined({ priority: names(staff), end: 3 });
  assert.equal(all.vacant, 3);
  assert.deepEqual(joinedNames(all), ["라"]);
});

test("2월만 별도 생성해도 같은 해의 1월 우선 명단이 적용된다", () => {
  const app = setup({}, { getItem: key => key === "vacationPlanJanuaryPriority" ?
    JSON.stringify({ 2027: ["가", "다"] }) : null });
  const start = new Date(2027, 1, 1), end = new Date(2027, 1, 5);
  const jan = app.januarySettings(start, end, staff);
  assert.equal(jan.hasJanuary, false);
  const result = app.regenerateTeachers(staff, new Map(), 1, start, end, new Set(), new Map(), new Map(), jan.names);
  assert.deepEqual(joinedNames(result), ["나", "라", "나", "라", "나"]);
});

test("이전 표의 2월 충돌만 해제하고 1월과 다른 사람의 고정 근무는 유지한다", () => {
  const state = { january: { names: new Set(["라"]) },
    assignments: new Map([["2027-1-29", [staff[3]]], ["2027-2-1", [staff[3], staff[1]]]]),
    pinnedSlots: new Map([["2027-1-29", new Set([0])], ["2027-2-1", new Set([0, 1])]]) };
  assert.match(planner().removeFebruaryConflicts(state), /고정 1건/);
  assert.deepEqual(state.assignments.get("2027-2-1"), [null, staff[1]]);
  assert.deepEqual([...state.pinnedSlots.get("2027-2-1")], [1]);
  assert.deepEqual([...state.pinnedSlots.get("2027-1-29")], [0]);
  assert.equal(planner().removeFebruaryConflicts(state), "");
});

test("명렬의 실무원과 실무사는 수동만으로 분류하고 개인 설정이 직위 기본값을 덮어쓴다", () => {
  const app = planner({});
  const rows = ["교무실무원", "교육 실무사", "행정실무원", "교사", "주무관", "사서교사"].map(
    (role, i) => [String(i + 1), role, String(i + 1), "", ""]);
  const roster = app.readStaff(rows, true);
  const defaults = app.classifyStaff(roster, new Map(), false, true);
  assert.deepEqual(defaults.map(p => p.mode), ["manual", "manual", "manual", "auto", "exclude", "auto"]);
  const changed = app.classifyStaff(roster, new Map([["4", "exclude"], ["5", "manual"], ["2", "auto"]]), false, true);
  assert.deepEqual(names(app.initialRotation(changed, "summer").queue), ["6", "2"]);
  assert.match(app.renderRoster(defaults), /data-duty-name="1"/);
});

test("수동만 선택하면 고정되지 않은 과거 근무만 빠지고 제외된 직원의 자리는 비워진다", () => {
  const app = planner({});
  const roster = app.classifyStaff(staff, new Map([["가", "manual"], ["나", "exclude"]]), false, true);
  const state = { assignments: new Map([["d1", [staff[0], staff[1]]], ["d2", [staff[0]]]]),
    pinnedSlots: new Map([["d1", new Set([1])], ["d2", new Set([0])]]), nextStaff: staff[0], nextQueueNames: names(staff) };
  assert.equal(app.applyStaffModes(state, roster), 2);
  assert.deepEqual(state.assignments.get("d1"), [null, null]);
  assert.equal(state.pinnedSlots.has("d1"), false);
  assert.equal(state.assignments.get("d2")[0].mode, "manual");
  assert.equal(state.nextStaff.name, "다");
  assert.deepEqual(names(state.staff), ["가", "다", "라"]);
});

test("통합 및 단일 방학에서 여러 차례 돌아도 수동 직원은 지정한 오후 한 칸만 맡는다", () => {
  const app = planner({});
  const roster = app.classifyStaff(staff, new Map([["나", "manual"]]), false, true);
  const { queue } = app.initialRotation(roster, "winter_endterm");
  const key = "2027-1-5";
  for (const generate of [app.combinedRotation, app.regenerateTeachers]) {
    for (const candidates of [queue, []]) {
      const result = generate(candidates, new Map(), 2, new Date(2027,0,4), new Date(2027,0,8),
        new Set(), new Map([[key, [null, roster[1]]]]), new Map([[key, new Set([1])]]), new Set(), new Map());
      assert.equal(result.assignments.get(key)[1].name, "나");
      assert.equal(joinedNames(result).filter(name => name === "나").length, 1);
      assert.equal(result.queueNames.includes("나"), false);
    }
  }
});

test("제외 명단은 숨긴 직원과 수동 직원을 구분하고 중복 사유를 한 줄에 모은다", () => {
  const app = planner({});
  const roster = app.classifyStaff(staff, new Map([["가","exclude"],["나","manual"]]), false, true);
  const state = {
    periods: app.combinedPeriods(new Date(2027,0,28),new Date(2027,0,29),new Date(2027,1,3),new Date(2027,1,4)),
    teachersPerDay: 2, semesterExcludedNames: new Set(["나"]),
    splitExclusions: new Map([["다", new Map([["2027-2-3", new Set(["all"])]])]]),
    january: { names: new Set(["다"]) },
    sourceUnavailableByDay: new Map([["2027-1-29",new Map([["다",new Set(["am"])]])]]),
    manualUnavailableByName: new Map([["다",new Map([["2027-1-29",new Set(["pm"])]])],
      ["라",new Map([["2027-2-1",new Set(["all"])]])]])
  };
  const rows = app.exclusionRows(state, roster);
  assert.deepEqual(rows.map(row => row.person.name), ["가","나","다"]);
  assert.deepEqual([...rows[0].reasons.keys()], ["exclude"]);
  assert.deepEqual([...rows[1].reasons.keys()], ["manual","vacation"]);
  assert.equal(rows[2].reasons.get("vacation"), "학기말방학 제외");
  assert.deepEqual([...rows[2].reasons.keys()], ["vacation","february","dates"]);
  assert.deepEqual(rows[2].details, ["1/29 오후"]);
});

test("직접 지정과 맞교환은 같은 교사의 오전·오후를 모두 유지하고 제외 시간은 지킨다", () => {
  const key = "2027-1-5";
  const state = { staff, teachersPerDay: 2, assignments: new Map([[key, [staff[0], staff[1]]]]),
    unavailableByDay: new Map(), pinnedSlots: new Map(), january: { names: new Set() } };
  const app = new Function("state", script.slice(0, script.indexOf('$("generateBtn").addEventListener')) +
    `latestState = state;
     refreshInteractiveOutput = savePinnedAssignments = setStatus = () => {};
     return { addAssignment, validateSwap, countsFromAssignments };`)(state);
  app.addAssignment(key, "가", 1);
  assert.deepEqual(names(state.assignments.get(key)), ["가", "가"]);
  assert.equal(app.countsFromAssignments(staff, state.assignments).get("가"), 2);
  assert.equal(app.validateSwap(state.assignments, [{ key }]), "");
  state.unavailableByDay.set(key, new Map([["가", new Set(["pm"])]]));
  assert.match(app.validateSwap(state.assignments, [{ key }]), /제외/);
  app.addAssignment(key, "나", 1);
  app.addAssignment(key, "가", 1);
  assert.deepEqual(names(state.assignments.get(key)), ["가", "나"]);
  app.addAssignment(key, "나", 0);
  assert.deepEqual(names(state.assignments.get(key)), ["나", "나"]);
});

test("근무표에서 끌면 서로 교환하고 빈칸으로 이동할 때는 출발 칸을 비운다", () => {
  const a = { key: "2027-1-4", index: 0 }, b = { key: "2027-1-5", index: 1 };
  const empty = { key: b.key, index: 0 };
  const state = { teachersPerDay: 2, holidays: new Map(), january: { names: new Set() },
    assignments: new Map([[a.key, [staff[0], staff[0]]], [b.key, [null, staff[1]]]]),
    pinnedSlots: new Map([[a.key, new Set([0])]]), unavailableByDay: new Map() };
  const move = new Function("state", script.slice(0, script.indexOf('$("generateBtn").addEventListener')) +
    `latestState = state;
     refreshInteractiveOutput = savePinnedAssignments = setStatus = addSwapHistory = showToast = () => {};
     return swapOrMove;`)(state);
  state.unavailableByDay.set(a.key, new Map([["나", new Set(["am"])]]));
  move(a, b, "가");
  assert.deepEqual(names(state.assignments.get(a.key)), ["가", "가"]);
  assert.ok(state.pinnedSlots.get(a.key).has(0));
  state.unavailableByDay.clear();
  move(a, b, "가");
  assert.deepEqual(names(state.assignments.get(a.key)), ["나", "가"]);
  assert.equal(state.assignments.get(b.key)[1].name, "가");
  assert.ok(state.pinnedSlots.get(b.key).has(1));
  move(b, empty, "가");
  assert.equal(state.assignments.get(b.key)[0].name, "가");
  assert.equal(state.assignments.get(b.key)[1], null);
  assert.deepEqual([...state.pinnedSlots.get(b.key)], [0]);
  move(empty, empty, "가");
  assert.equal(joinedNames(state).length, 3);
});

test("엑셀과 HTML은 배정이 비어 있는 근무 칸에만 색을 넣는다", () => {
  const { downloadTable } = planner();
  const result = downloadTable([["월/일","요일","교육 활동 계획","오전","오후"],
    ["1/1","금","","",""], ["1/2","토","<활동>","가",""], ["1/3","일","","가","가"]]);
  assert.equal(result.match(/background-color/g).length, 3);
  assert.match(result, /&lt;활동&gt;<\/td><td>가<\/td><td style="background-color:#E2E5E9">/);
  assert.match(downloadTable([["월/일","요일","교육 활동 계획","근무교사"],["1/1","금","",""]]),
    /<td><\/td><td style="background-color:#E2E5E9"><\/td>/);
});

test("한글 파일은 오전·오후 빈 칸에만 음영을 넣고 이름과 여러 줄 활동을 보존한다", async () => {
  const rows = [["월/일","요일","교육 활동 계획","오전","오후"],
    ["1/1","금","도서관 & <개방>\n특강","가",""], ["1/2","토","","",""], ["1/3","일","","나","나"]];
  const zip = await planner().unzipEntries(createVacationHwpx(rows));
  assert.equal(zip.names[0], "mimetype");
  assert.equal(await zip.text("mimetype"), "application/hwp+zip");
  assert.match(await zip.text("Contents/header.xml"), /faceColor="#E2E5E9"/);
  const body = await zip.text("Contents/section0.xml");
  assert.match(body, /<hp:visibility /);
  assert.match(body, /rowCnt="4" colCnt="5"/);
  assert.match(body, /도서관 &amp; &lt;개방&gt;<\/hp:t>.*<hp:t>특강/s);
  assert.equal(body.match(/borderFillIDRef="4"/g).length, 3);
  assert.equal(body.match(/<hp:t>나<\/hp:t>/g).length, 2);
});

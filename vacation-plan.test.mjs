import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./tools/vacation-plan.html", import.meta.url), "utf8");
const script = html.split("<script>")[1].split("</script>")[0];
const setup = new Function("document", "localStorage",
  script.slice(0, script.indexOf('$("generateBtn").addEventListener')) +
  "\nreturn { initialRotation, regenerateTeachers, loadSavedSettings };");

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

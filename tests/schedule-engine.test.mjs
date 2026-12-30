import test from "node:test";
import assert from "node:assert/strict";
import {
  checkSlot, diagnose, remainingHours, remainingPattern, scoreSchedule, sessionOf, solve, splitHours, verifySchedule,
} from "../lib/schedule-engine.ts";

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"];

/** 9 rombel x 38 JP di 40 slot; tiap guru memegang 3 atau 9 rombel. */
function smp() {
  const plan = [
    ["ind", 6, 3], ["mat", 5, 3], ["ipa", 5, 3], ["ing", 4, 3], ["ips", 4, 3],
    ["pai", 3, 9], ["pkn", 3, 9], ["pjok", 3, 9], ["seni", 3, 9], ["inf", 2, 9],
  ];
  const classes = Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, name: `K${i}` }));
  const allocations = classes.flatMap((c, i) =>
    plan.map(([s, h, k]) => ({
      id: s + c.id, classId: c.id, subjectId: s, teacherId: s + Math.floor(i / k), hoursPerWeek: h,
    }))
  );
  return {
    classes,
    allocations,
    subjects: plan.map(([id]) => ({ id, name: id })),
    teachers: [...new Set(allocations.map((a) => a.teacherId))].map((id) => ({ id, name: id })),
    rooms: [],
    relations: [],
    timeSlots: DAYS.flatMap((day) =>
      // Jam ke-5 istirahat
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ id: `${day}${n}`, day, slotNumber: n, isBreak: n === 5 }))
    ),
  };
}

const hoursPerDay = (data, placements, key) => {
  const day = new Map(data.timeSlots.map((s) => [s.id, s.day]));
  const count = {};
  for (const p of placements) {
    const k = `${key(p)}|${day.get(p.timeSlotId)}`;
    count[k] = (count[k] || 0) + 1;
  }
  return count;
};

for (const [mode, limit] of [["spread", 2], ["compact", 2], ["block", 3]]) {
  test(`mode ${mode}: penuh, tanpa bentrok, tidak menumpuk`, async () => {
    const data = smp();
    const { placements, unplaced } = await solve(data, mode);
    assert.deepEqual(unplaced, []);
    assert.equal(placements.length, 342);
    assert.deepEqual(verifySchedule(data, placements), { conflicts: [], warnings: [] });
    const daily = Object.values(hoursPerDay(data, placements, (p) => p.classId + p.subjectId));
    assert.ok(Math.max(...daily) <= limit);
  });
}

test("jam off, batas guru, dan ruangan dipatuhi", async () => {
  const data = smp();
  const pjok = data.teachers.find((t) => t.id === "pjok0");
  pjok.offSlotIds = data.timeSlots.filter((s) => s.day === "friday").map((s) => s.id);
  data.teachers.find((t) => t.id === "mat0").maxHoursPerDay = 4;
  data.rooms = [{ id: "lab", name: "Lab", capacity: 1 }];
  data.subjects.find((s) => s.id === "inf").roomId = "lab";
  data.subjects.find((s) => s.id === "ing").maxHoursPerDay = 1;

  const { placements, unplaced } = await solve(data, "block");
  assert.deepEqual(unplaced, []);
  assert.deepEqual(verifySchedule(data, placements), { conflicts: [], warnings: [] });
  assert.ok(!placements.some((p) => p.teacherId === "pjok0" && p.timeSlotId.startsWith("friday")));
});

test("ruangan dipakai bergantian oleh dua mapel dengan guru berbeda", async () => {
  const data = smp();
  data.rooms = [{ id: "lab", name: "Lab", capacity: 1 }];
  data.subjects.filter((s) => s.id === "inf" || s.id === "pkn").forEach((s) => (s.roomId = "lab"));
  // 9 x (2 + 3) = 45 JP tidak muat di 40 slot
  assert.match(diagnose(data).join(), /Lab dibutuhkan 45 JP/);
  data.rooms[0].capacity = 2;
  assert.deepEqual(diagnose(data), []);
  const { placements, unplaced } = await solve(data, "spread");
  assert.deepEqual(unplaced, []);
  assert.deepEqual(verifySchedule(data, placements).conflicts, []);
});

test("kartu tetap tidak bergeser", async () => {
  const data = smp();
  const fixed = [
    { classId: "c0", teacherId: "mat0", subjectId: "mat", timeSlotId: "friday9" },
    { classId: "c1", teacherId: "ind0", subjectId: "ind", timeSlotId: "monday1" },
  ];
  const { placements, unplaced } = await solve(data, "compact", fixed);
  assert.deepEqual(unplaced, []);
  for (const f of fixed) {
    assert.ok(placements.some((p) => Object.keys(f).every((k) => p[k] === f[k])));
  }
});

test("mustahil penuh: tetap memberi hasil dan alasan, tanpa bentrok", async () => {
  const data = smp();
  data.allocations.find((a) => a.id === "matc0").hoursPerWeek = 9; // K0 jadi 42 JP
  assert.match(diagnose(data).join(), /K0 butuh 42 JP/);
  const { placements, unplaced } = await solve(data, "spread", [], { budgetMs: 1500 });
  assert.equal(unplaced.reduce((n, u) => n + u.hours, 0) + placements.length, 346);
  assert.ok(placements.length >= 342);
  assert.deepEqual(verifySchedule(data, placements).conflicts, []);
});

test("tanpa slot pelajaran tidak error", async () => {
  const data = { ...smp(), timeSlots: [] };
  assert.equal((await solve(data, "spread")).placements.length, 0);
  assert.equal(diagnose(data).length, 1);
});

test("checkSlot menjelaskan bentrok dan peringatan", () => {
  const data = smp();
  const slot = data.timeSlots[0];
  const lesson = { classId: "c1", teacherId: "mat0", subjectId: "mat" };
  const other = { classId: "c0", teacherId: "mat0", subjectId: "mat", timeSlotId: slot.id };
  assert.equal(checkSlot(data, [], lesson, slot).level, "ok");
  assert.match(checkSlot(data, [other], lesson, slot).reasons[0], /sedang mengajar di K0/);
  assert.equal(checkSlot(data, [], lesson, data.timeSlots[4]).level, "conflict");
  data.teachers.find((t) => t.id === "mat0").maxHoursPerDay = 1;
  assert.equal(checkSlot(data, [other], lesson, data.timeSlots[1]).level, "warning");
});

test("splitHours", () => {
  assert.deepEqual(splitHours(5, 3), [3, 2]);
  assert.deepEqual(splitHours(4, 3), [2, 2]);
  assert.deepEqual(splitHours(5, 2), [2, 2, 1]);
});

/** Gabungkan alokasi mapel di kelas `ids` menjadi satu. */
function join(data, subjectId, ids) {
  const [first, ...rest] = ids;
  data.allocations = data.allocations.filter(
    (a) => a.subjectId !== subjectId || !rest.includes(a.classId)
  );
  data.allocations.find((a) => a.subjectId === subjectId && a.classId === first).jointClassIds = rest;
}
const slotsOf = (placements, subjectId, classId) =>
  placements.filter((p) => p.subjectId === subjectId && p.classId === classId).map((p) => p.timeSlotId).sort();

test("kelas gabungan selalu di jam yang sama dan bukan bentrok", async () => {
  const data = smp();
  join(data, "pjok", ["c0", "c1", "c2"]);
  const { placements, unplaced } = await solve(data, "block");
  assert.deepEqual(unplaced, []);
  assert.equal(placements.length, 342);
  assert.deepEqual(verifySchedule(data, placements), { conflicts: [], warnings: [] });
  assert.deepEqual(slotsOf(placements, "pjok", "c0"), slotsOf(placements, "pjok", "c2"));
  assert.equal(sessionOf(data, placements, placements.find((p) => p.subjectId === "pjok" && p.classId === "c1")).length, 3);
  assert.equal(remainingHours(data.allocations, []).reduce((n, r) => n + r.hours, 0), 342 - 6);
});

test("pola sesi diikuti, termasuk saat sebagian terkunci", async () => {
  const data = smp();
  data.allocations.filter((a) => a.subjectId === "ind").forEach((a) => (a.sessionPattern = [2, 2, 2]));
  data.allocations.filter((a) => a.subjectId === "mat").forEach((a) => (a.sessionPattern = [3, 2]));
  const fixed = ["monday1", "monday2"].map((timeSlotId) => ({
    classId: "c0", teacherId: "ind0", subjectId: "ind", timeSlotId,
  }));
  const { placements, unplaced } = await solve(data, "spread", fixed);
  assert.deepEqual(unplaced, []);
  assert.deepEqual(verifySchedule(data, placements), { conflicts: [], warnings: [] });
});

test("empat relasi kartu dipatuhi", async () => {
  const data = smp();
  data.relations = [
    { id: "1", type: "notSameDay", subjectIds: ["pai", "pkn"], classIds: [] },
    { id: "2", type: "notAdjacent", subjectIds: ["mat", "ipa"], classIds: [] },
    { id: "3", type: "notAtEdge", subjectIds: ["pjok"], classIds: [], edge: "last" },
    { id: "4", type: "sameTime", subjectIds: ["ing"], classIds: ["c0", "c3", "c6"] },
  ];
  assert.deepEqual(diagnose(data), []);
  const { placements, unplaced } = await solve(data, "block");
  assert.deepEqual(unplaced, []);
  assert.deepEqual(verifySchedule(data, placements), { conflicts: [], warnings: [] });
  assert.deepEqual(slotsOf(placements, "ing", "c0"), slotsOf(placements, "ing", "c6"));
});

test("batas nonstop, jam kosong, dan jam yang dihindari guru", async () => {
  const data = smp();
  const mat = data.teachers.find((t) => t.id === "mat0");
  mat.maxConsecutive = 3;
  mat.maxGapsPerDay = 3;
  mat.avoidSlotIds = data.timeSlots.filter((s) => s.day === "monday").map((s) => s.id);
  const { placements, unplaced } = await solve(data, "compact");
  assert.deepEqual(unplaced, []);
  const report = verifySchedule(data, placements);
  assert.deepEqual(report.conflicts, []);
  assert.deepEqual(report.warnings, []);
});

test("mapel berjeda hari dan tidak terpotong istirahat", async () => {
  const data = smp();
  Object.assign(data.subjects.find((s) => s.id === "ips"), { spaceDays: true, keepWhole: true });
  const { placements, unplaced } = await solve(data, "compact");
  assert.deepEqual(unplaced, []);
  let close = 0;
  for (const c of data.classes) {
    const days = [...new Set(slotsOf(placements, "ips", c.id).map((id) => DAYS.indexOf(id.slice(0, -1))))].sort();
    if (days.length > 1 && days[1] - days[0] === 1) close++;
    const slots = slotsOf(placements, "ips", c.id);
    assert.ok(!DAYS.some((d) => slots.includes(`${d}4`) && slots.includes(`${d}6`)));
  }
  assert.ok(close <= 2, `${close} kelas tanpa jeda`);
});

test("skor kualitas turun bila ada masalah", async () => {
  const data = smp();
  const { placements } = await solve(data, "block");
  const good = scoreSchedule(data, placements, verifySchedule(data, placements)).score;
  const half = placements.slice(0, 300);
  const bad = scoreSchedule(data, half, verifySchedule(data, half)).score;
  assert.ok(good >= 90, `skor ${good}`);
  assert.ok(bad < good);
  assert.equal(scoreSchedule(data, [], { conflicts: [], warnings: [] }).score, 0);
});

test("remainingPattern", () => {
  assert.deepEqual(remainingPattern([3, 2], [2]), [3]);
  assert.deepEqual(remainingPattern([2, 2], [1]), [2, 1]);
  assert.deepEqual(remainingPattern([2, 2], [3]), []);
});

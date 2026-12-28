import test from "node:test";
import assert from "node:assert/strict";
import { checkSlot, diagnose, solve, splitHours, verifySchedule } from "../lib/schedule-engine.ts";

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
  const { placements, unplaced } = await solve(data, "spread", [], 1500);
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

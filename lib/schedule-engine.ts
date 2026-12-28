/**
 * Mesin jadwal: satu sumber aturan bentrok untuk generator dan papan manual.
 * Murni (tanpa localStorage/DOM) supaya bisa dites langsung dengan `npm test`.
 */

import type {
  CardRelation,
  Class,
  Room,
  ScheduleEntry,
  ScheduleGenerateMode,
  Subject,
  Teacher,
  TeachingAllocation,
  TimeSlot,
} from "./types";

export interface EngineData {
  timeSlots: TimeSlot[];
  classes: Class[];
  teachers: Teacher[];
  subjects: Subject[];
  rooms: Room[];
  allocations: TeachingAllocation[];
  relations: CardRelation[];
}

/** Satu jam pelajaran satu kelas. */
export interface Lesson {
  classId: string;
  teacherId: string;
  subjectId: string;
}

export interface Placement extends Lesson {
  timeSlotId: string;
}

export interface Unplaced {
  allocation: TeachingAllocation;
  hours: number;
}

export interface SolveResult {
  placements: Placement[];
  unplaced: Unplaced[];
  attempts: number;
}

export interface SlotCheck {
  level: "ok" | "warning" | "conflict";
  reasons: string[];
}

export interface ScheduleReport {
  conflicts: string[];
  warnings: string[];
}

export interface QualityScore {
  score: number; // 0-100
  details: { label: string; count: number }[];
}

const DAY_ORDER = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** Batas JP mapel yang sama per hari bila mapel tidak punya batas sendiri. */
const DEFAULT_DAILY_LIMIT: Record<ScheduleGenerateMode, number> = {
  spread: 2,
  compact: 2,
  block: 3,
};

function byId<T extends { id: string }>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

function unique<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

function lessonSlotsOf(slots: TimeSlot[], day: string): TimeSlot[] {
  return slots
    .filter((s) => s.day === day && !s.isBreak)
    .sort((a, b) => a.slotNumber - b.slotNumber);
}

export function classesOf(allocation: TeachingAllocation): string[] {
  return unique([allocation.classId, ...(allocation.jointClassIds || [])]);
}

function lessonsOf(allocation: TeachingAllocation): Lesson[] {
  return classesOf(allocation).map((classId) => ({
    classId,
    teacherId: allocation.teacherId,
    subjectId: allocation.subjectId,
  }));
}

function covers(allocation: TeachingAllocation, lesson: Partial<Lesson>): boolean {
  return (
    allocation.teacherId === lesson.teacherId &&
    allocation.subjectId === lesson.subjectId &&
    classesOf(allocation).includes(lesson.classId!)
  );
}

/** Semua kelas yang mengikuti pelajaran ini bersama-sama (termasuk kelasnya sendiri). */
export function jointClasses(data: EngineData, lesson: Lesson): string[] {
  const allocation = data.allocations.find((a) => covers(a, lesson));
  return allocation ? classesOf(allocation) : [lesson.classId];
}

/** Kartu-kartu yang harus bergerak bersama `entry` karena kelas gabungan. */
export function sessionOf(
  data: EngineData,
  entries: ScheduleEntry[],
  entry: ScheduleEntry
): ScheduleEntry[] {
  if (!entry.teacherId || !entry.subjectId) return [entry];
  const classIds = jointClasses(data, entry as Lesson);
  return entries.filter(
    (e) =>
      e === entry ||
      (e.timeSlotId === entry.timeSlotId &&
        e.teacherId === entry.teacherId &&
        e.subjectId === entry.subjectId &&
        classIds.includes(e.classId))
  );
}

function relationApplies(relation: CardRelation, classId: string): boolean {
  return relation.classIds.length === 0 || relation.classIds.includes(classId);
}

/** Mapel lain yang dilarang berdekatan dengan `lesson` menurut aturan `type`. */
function rivals(
  relations: CardRelation[],
  type: "notSameDay" | "notAdjacent",
  lesson: Lesson
): string[] {
  return relations
    .filter(
      (r) =>
        r.type === type &&
        r.subjectIds.includes(lesson.subjectId) &&
        relationApplies(r, lesson.classId)
    )
    .flatMap((r) => r.subjectIds.filter((id) => id !== lesson.subjectId));
}

/** Panjang rangkaian jam berurutan (nomor slot bersambung) yang memuat `at`. */
function runLength(slotNumbers: number[], at: number): number {
  const set = new Set(slotNumbers);
  let length = 1;
  for (let n = at - 1; set.has(n); n--) length++;
  for (let n = at + 1; set.has(n); n++) length++;
  return length;
}

/** Jam kosong di antara posisi pertama dan terakhir. */
function countGaps(positions: number[]): number {
  if (positions.length === 0) return 0;
  return Math.max(...positions) - Math.min(...positions) + 1 - new Set(positions).size;
}

// ==================== CEK SLOT (papan manual) ====================

/** Apakah `lesson` boleh menempati `slot`, dibandingkan dengan `others`? */
export function checkSlot(
  data: EngineData,
  others: ScheduleEntry[],
  lesson: Lesson,
  slot: TimeSlot
): SlotCheck {
  const conflicts: string[] = [];
  const warnings: string[] = [];
  const className = (id: string) => data.classes.find((c) => c.id === id)?.name || "kelas lain";
  const subjectName = (id: string) => data.subjects.find((s) => s.id === id)?.name || "mapel lain";
  const teacher = data.teachers.find((t) => t.id === lesson.teacherId);
  const subject = data.subjects.find((s) => s.id === lesson.subjectId);
  const teacherName = teacher?.name || "Guru";
  const mates = jointClasses(data, lesson);
  const isMate = (e: Partial<Lesson>) =>
    e.teacherId === lesson.teacherId &&
    e.subjectId === lesson.subjectId &&
    mates.includes(e.classId!);

  if (slot.isBreak) conflicts.push(`Slot ini untuk ${slot.activityLabel || "istirahat"}`);

  const sameTime = others.filter((e) => e.timeSlotId === slot.id);
  if (sameTime.some((e) => e.classId === lesson.classId)) {
    conflicts.push(`${className(lesson.classId)} sudah ada pelajaran di jam ini`);
  }
  const busy = sameTime.find(
    (e) => e.teacherId === lesson.teacherId && e.classId !== lesson.classId && !isMate(e)
  );
  if (busy) conflicts.push(`${teacherName} sedang mengajar di ${className(busy.classId)}`);
  if (teacher?.offSlotIds?.includes(slot.id)) {
    conflicts.push(`${teacherName} tidak bisa mengajar di jam ini`);
  }

  const room = data.rooms.find((r) => r.id === subject?.roomId);
  if (room) {
    // Kelas gabungan dihitung satu pemakaian.
    const used = new Set(
      sameTime
        .filter(
          (e) =>
            e.classId !== lesson.classId &&
            !isMate(e) &&
            data.subjects.find((s) => s.id === e.subjectId)?.roomId === room.id
        )
        .map((e) => `${e.teacherId}|${e.subjectId}`)
    ).size;
    if (used >= room.capacity) conflicts.push(`${room.name} sudah terpakai penuh`);
  }

  const daySlots = lessonSlotsOf(data.timeSlots, slot.day);
  const slotById = byId(daySlots);
  const sameDay = others.filter((e) => slotById.has(e.timeSlotId));
  const numberOf = (e: ScheduleEntry) => slotById.get(e.timeSlotId)!.slotNumber;

  if (teacher) {
    const numbers = unique([
      ...sameDay.filter((e) => e.teacherId === teacher.id).map(numberOf),
      slot.slotNumber,
    ]);
    if (teacher.maxHoursPerDay && numbers.length > teacher.maxHoursPerDay) {
      warnings.push(`${teacherName} jadi ${numbers.length} JP hari itu (batas ${teacher.maxHoursPerDay})`);
    }
    const run = runLength(numbers, slot.slotNumber);
    if (teacher.maxConsecutive && run > teacher.maxConsecutive) {
      warnings.push(`${teacherName} jadi ${run} JP tanpa jeda (batas ${teacher.maxConsecutive})`);
    }
    const gaps = countGaps(numbers.map((n) => daySlots.findIndex((s) => s.slotNumber === n)));
    if (teacher.maxGapsPerDay !== undefined && gaps > teacher.maxGapsPerDay) {
      warnings.push(`${teacherName} jadi ${gaps} jam kosong hari itu (batas ${teacher.maxGapsPerDay})`);
    }
    if (teacher.avoidSlotIds?.includes(slot.id)) {
      warnings.push(`${teacherName} lebih suka tidak mengajar di jam ini`);
    }
  }

  const classDay = sameDay.filter((e) => e.classId === lesson.classId);
  if (subject?.maxHoursPerDay) {
    const hours = classDay.filter((e) => e.subjectId === subject.id).length + 1;
    if (hours > subject.maxHoursPerDay) {
      warnings.push(`${subject.name} jadi ${hours} JP hari itu (batas ${subject.maxHoursPerDay})`);
    }
  }

  for (const id of rivals(data.relations, "notSameDay", lesson)) {
    if (classDay.some((e) => e.subjectId === id)) {
      warnings.push(`${subjectName(lesson.subjectId)} tidak boleh sehari dengan ${subjectName(id)}`);
    }
  }
  for (const id of rivals(data.relations, "notAdjacent", lesson)) {
    if (classDay.some((e) => e.subjectId === id && Math.abs(numberOf(e) - slot.slotNumber) === 1)) {
      warnings.push(`${subjectName(lesson.subjectId)} tidak boleh bersambung dengan ${subjectName(id)}`);
    }
  }
  for (const r of data.relations) {
    if (!r.subjectIds.includes(lesson.subjectId) || !relationApplies(r, lesson.classId)) continue;
    if (r.type === "notAtEdge") {
      if (r.edge !== "last" && daySlots[0]?.id === slot.id) {
        warnings.push(`${subjectName(lesson.subjectId)} tidak boleh di jam pertama`);
      }
      if (r.edge !== "first" && daySlots[daySlots.length - 1]?.id === slot.id) {
        warnings.push(`${subjectName(lesson.subjectId)} tidak boleh di jam terakhir`);
      }
    }
    if (r.type === "sameTime") {
      // Diperiksa per hari: kelas pasangan yang sudah terjadwal harus ikut di jam ini.
      const missing = r.classIds.filter(
        (id) =>
          id !== lesson.classId &&
          others.some((e) => e.classId === id && e.subjectId === lesson.subjectId) &&
          !sameTime.some((e) => e.classId === id && e.subjectId === lesson.subjectId)
      );
      if (missing.length) {
        warnings.push(
          `${subjectName(lesson.subjectId)} seharusnya bersamaan dengan ${missing.map(className).join(", ")}`
        );
      }
    }
  }

  if (conflicts.length) return { level: "conflict", reasons: conflicts };
  if (warnings.length) return { level: "warning", reasons: warnings };
  return { level: "ok", reasons: [] };
}

/** Panjang sesi yang benar-benar terjadi, misalnya [2, 2]; istirahat tidak memutus sesi. */
function actualSessions(data: EngineData, entries: Placement[]): number[] {
  const ids = new Set(entries.map((e) => e.timeSlotId));
  const sessions: number[] = [];
  for (const day of DAY_ORDER) {
    let run = 0;
    for (const slot of lessonSlotsOf(data.timeSlots, day)) {
      if (ids.has(slot.id)) run++;
      else if (run) {
        sessions.push(run);
        run = 0;
      }
    }
    if (run) sessions.push(run);
  }
  return sessions.sort((a, b) => b - a);
}

/** Periksa seluruh jadwal: bentrok, pelanggaran batas, dan kartu tanpa alokasi. */
export function verifySchedule(data: EngineData, entries: ScheduleEntry[]): ScheduleReport {
  const conflicts = new Set<string>();
  const warnings = new Set<string>();
  const slots = byId(data.timeSlots);
  const classes = byId(data.classes);
  const subjects = byId(data.subjects);
  const labelOf = (l: Partial<Lesson>) =>
    `${classes.get(l.classId!)?.name || "?"} ${subjects.get(l.subjectId!)?.name || "?"}`;
  const lessons = entries.filter((e) => e.teacherId && e.subjectId);
  const byLesson = groupBy(lessons, (e) => `${e.classId}|${e.teacherId}|${e.subjectId}`);

  for (const entry of lessons) {
    const slot = slots.get(entry.timeSlotId);
    if (!slot) {
      conflicts.add(`${labelOf(entry)}: slot waktunya sudah dihapus`);
      continue;
    }
    const check = checkSlot(data, lessons.filter((e) => e !== entry), entry as Lesson, slot);
    const target = check.level === "conflict" ? conflicts : warnings;
    check.reasons.forEach((reason) =>
      target.add(`${labelOf(entry)}, jam ${slot.slotNumber}: ${reason}`)
    );
  }

  byLesson.forEach((list) => {
    const quota = data.allocations
      .filter((a) => covers(a, list[0] as Lesson))
      .reduce((n, a) => n + a.hoursPerWeek, 0);
    if (list.length > quota) {
      warnings.add(`${labelOf(list[0])}: melebihi atau tidak ada di Alokasi Mengajar`);
    }
  });

  for (const a of data.allocations) {
    const own = (id: string) => byLesson.get(`${id}|${a.teacherId}|${a.subjectId}`) || [];
    const first = own(a.classId);
    const when = new Set(first.map((e) => e.timeSlotId));
    for (const id of a.jointClassIds || []) {
      const mine = own(id);
      if (mine.length !== first.length || mine.some((e) => !when.has(e.timeSlotId))) {
        warnings.add(`${labelOf({ ...a, classId: id })}: belum bersama kelas gabungannya`);
      }
    }
    if (a.sessionPattern?.length && first.length === a.hoursPerWeek) {
      const want = [...a.sessionPattern].sort((x, y) => y - x).join("+");
      const got = actualSessions(data, first as Placement[]).join("+");
      if (got !== want) warnings.add(`${labelOf(a)}: pola sesi jadi ${got}, diminta ${want}`);
    }
  }
  return { conflicts: Array.from(conflicts), warnings: Array.from(warnings) };
}

/** Skor kerapian 0-100 beserta hal-hal yang menguranginya. */
export function scoreSchedule(
  data: EngineData,
  entries: ScheduleEntry[],
  report: ScheduleReport
): QualityScore {
  const placedHours = entries.length;
  const missing = remainingHours(data.allocations, entries).reduce(
    (n, r) => n + r.hours * classesOf(r.allocation).length,
    0
  );
  let classHoles = 0;
  let teacherGaps = 0;
  for (const day of DAY_ORDER) {
    const position = new Map(lessonSlotsOf(data.timeSlots, day).map((s, i) => [s.id, i]));
    const today = entries.filter((e) => position.has(e.timeSlotId));
    const positions = (list: ScheduleEntry[]) => list.map((e) => position.get(e.timeSlotId)!);
    groupBy(today, (e) => e.classId).forEach((list) => {
      classHoles += Math.max(...positions(list)) + 1 - list.length;
    });
    groupBy(today, (e) => e.teacherId || "").forEach((list) => {
      teacherGaps += countGaps(positions(list));
    });
  }

  const details = [
    { label: "Bentrok", count: report.conflicts.length, weight: 10 },
    { label: "JP belum terpasang", count: missing, weight: 4 },
    { label: "Peringatan aturan", count: report.warnings.length, weight: 1.5 },
    { label: "Jam kosong kelas sebelum pulang", count: classHoles, weight: 1.5 },
    { label: "Jam tunggu guru", count: teacherGaps, weight: 0.2 },
  ];
  const penalty = details.reduce((n, d) => n + d.count * d.weight, 0);
  const total = placedHours + missing;
  let score = total === 0 || placedHours === 0 ? 0 : Math.round(100 * (1 - penalty / total));
  // Jangan pernah tampil sempurna selama masih ada bentrok atau sisa.
  if (report.conflicts.length || missing) score = Math.min(score, 95);
  return {
    score: Math.max(0, score),
    details: details.map(({ label, count }) => ({ label, count })),
  };
}

/** JP yang belum terpasang per alokasi. Kelas gabungan dihitung per sesi, bukan per kelas. */
export function remainingHours(
  allocations: TeachingAllocation[],
  entries: { timeSlotId: string; classId: string; teacherId?: string; subjectId?: string }[]
): Unplaced[] {
  const groups = groupBy(entries, (e) => `${e.teacherId}|${e.subjectId}`);
  return allocations
    .map((allocation) => {
      const mine = (groups.get(`${allocation.teacherId}|${allocation.subjectId}`) || []).filter(
        (e) => covers(allocation, e)
      );
      return {
        allocation,
        hours: allocation.hoursPerWeek - new Set(mine.map((e) => e.timeSlotId)).size,
      };
    })
    .filter((item) => item.hours > 0);
}

// ==================== DIAGNOSA ====================

/** Hal yang secara hitungan pasti membuat jadwal tidak bisa penuh. */
export function diagnose(data: EngineData): string[] {
  const problems: string[] = [];
  const lessonSlots = data.timeSlots.filter((s) => !s.isBreak);
  if (lessonSlots.length === 0) return ["Belum ada slot pelajaran. Isi dulu di menu Slot Waktu."];
  if (data.allocations.length === 0) return ["Belum ada data di menu Alokasi Mengajar."];

  const days = Array.from(groupBy(lessonSlots, (s) => s.day).values());
  const longestDay = Math.max(...days.map((d) => d.length));
  const sum = (list: { hoursPerWeek: number }[]) => list.reduce((n, a) => n + a.hoursPerWeek, 0);
  const className = (id: string) => data.classes.find((c) => c.id === id)?.name;
  const perClass = data.allocations.flatMap((a) =>
    lessonsOf(a).map((l) => ({ ...l, hoursPerWeek: a.hoursPerWeek }))
  );

  groupBy(perClass, (a) => a.classId).forEach((list, id) => {
    const name = className(id);
    if (name && sum(list) > lessonSlots.length) {
      problems.push(`Kelas ${name} butuh ${sum(list)} JP, slot hanya ${lessonSlots.length}.`);
    }
  });

  groupBy(data.allocations, (a) => a.teacherId).forEach((list, id) => {
    const teacher = data.teachers.find((t) => t.id === id);
    if (!teacher) return;
    const capacity = days.reduce((total, slots) => {
      const free = slots.filter((s) => !teacher.offSlotIds?.includes(s.id)).length;
      return total + Math.min(free, teacher.maxHoursPerDay || free);
    }, 0);
    if (sum(list) > capacity) {
      problems.push(`${teacher.name} mengajar ${sum(list)} JP, waktunya hanya cukup ${capacity} JP.`);
    }
  });

  for (const room of data.rooms) {
    const ids = new Set(data.subjects.filter((s) => s.roomId === room.id).map((s) => s.id));
    const need = sum(data.allocations.filter((a) => ids.has(a.subjectId)));
    if (need > room.capacity * lessonSlots.length) {
      problems.push(`${room.name} dibutuhkan ${need} JP, hanya tersedia ${room.capacity * lessonSlots.length} JP.`);
    }
  }

  groupBy(perClass, (a) => `${a.classId}|${a.subjectId}`).forEach((list) => {
    const subject = data.subjects.find((s) => s.id === list[0].subjectId);
    const name = className(list[0].classId);
    const limit = subject?.maxHoursPerDay;
    if (!limit || !name) return;
    const capacity = days.reduce((n, slots) => n + Math.min(limit, slots.length), 0);
    if (sum(list) > capacity) {
      problems.push(`${subject.name} di ${name} ${sum(list)} JP, dengan batas ${limit} JP/hari hanya muat ${capacity} JP.`);
    }
  });

  for (const a of data.allocations) {
    if (!a.sessionPattern?.length) continue;
    const subject = data.subjects.find((s) => s.id === a.subjectId);
    const teacher = data.teachers.find((t) => t.id === a.teacherId);
    const longest = Math.max(...a.sessionPattern);
    const limit = Math.min(
      subject?.maxHoursPerDay || Infinity,
      teacher?.maxHoursPerDay || Infinity,
      teacher?.maxConsecutive || Infinity,
      longestDay
    );
    if (longest > limit) {
      problems.push(
        `Pola ${a.sessionPattern.join("+")} untuk ${subject?.name} di ${className(a.classId)} melebihi batas ${limit} JP.`
      );
    }
  }

  for (const r of data.relations) {
    if (r.type !== "sameTime") continue;
    const units = data.allocations.filter(
      (a) => r.subjectIds.includes(a.subjectId) && classesOf(a).some((id) => r.classIds.includes(id))
    );
    const name = data.subjects.find((s) => s.id === r.subjectIds[0])?.name;
    if (unique(units.map((a) => a.teacherId)).length < units.length) {
      problems.push(
        `${name} diatur bersamaan, tapi ada guru yang memegang lebih dari satu kelasnya. Pakai kelas gabungan atau guru berbeda.`
      );
    }
  }
  return problems;
}

// ==================== SOLVER ====================

/** Blok yang tergusur lebih dari ini dipecah menjadi jam tunggal. */
const MAX_EVICTIONS = 15;
/** Pola sesi yang diminta pengguna dipertahankan jauh lebih lama. */
const MAX_PATTERN_EVICTIONS = 80;

/**
 * Satu sesi yang dipasang sekaligus. Bisa memuat beberapa kelas (kelas gabungan)
 * dan beberapa guru (relasi "waktu bersamaan").
 */
interface Block {
  lessons: Lesson[];
  classIds: string[];
  teacherIds: string[];
  /** Ruangan yang dipakai; berulang bila dipakai lebih dari satu sesi. */
  roomIds: string[];
  limits: number[]; // batas JP mapel per hari, sejajar dengan lessons
  size: number;
  start: number; // indeks slot pelajaran, -1 = belum terpasang
  locked: boolean;
  weight: number; // naik setiap kali tergusur, supaya tidak berputar-putar
  patterned: boolean;
}

/** 5 JP dengan maksimal 3 menjadi [3, 2]; 4 JP menjadi [2, 2]. */
export function splitHours(hours: number, max: number): number[] {
  const count = Math.ceil(hours / max);
  return Array.from({ length: count }, (_, i) =>
    Math.floor(hours / count) + (i < hours % count ? 1 : 0)
  );
}

/** Sisa pola setelah jam terkunci (dikelompokkan per hari) diambil dari pola. */
export function remainingPattern(pattern: number[], usedPerDay: number[]): number[] {
  const parts = [...pattern].sort((a, b) => a - b);
  for (const used of [...usedPerDay].sort((a, b) => b - a)) {
    const at = parts.findIndex((p) => p >= used);
    if (at === -1) return []; // tidak cocok lagi dengan pola
    parts[at] -= used;
    parts.sort((a, b) => a - b);
  }
  return parts.filter((p) => p > 0).sort((a, b) => b - a);
}

class Attempt {
  blocks: Block[] = [];
  slots: TimeSlot[] = [];
  /** Posisi jam di harinya, 0 = jam pelajaran pertama. */
  private position: number[] = [];
  private dayIndex: number[] = [];
  private dayStart: number[] = [];
  private dayEnd: number[] = [];
  private classAt = new Map<string, Block>();
  private teacherAt = new Map<string, Block>();
  private roomAt = new Map<string, Block[]>();
  private classDay = new Map<string, Set<Block>>();
  private teacherDay = new Map<string, Set<Block>>();
  private subjectDay = new Map<string, Set<Block>>();
  private off = new Set<string>();
  private avoid = new Set<string>();
  private teachers: Map<string, Teacher>;
  private subjects: Map<string, Subject>;
  private rooms: Map<string, Room>;
  private mode: ScheduleGenerateMode;
  private relations: CardRelation[];
  private rivalCache = new Map<string, string[]>();

  constructor(data: EngineData, mode: ScheduleGenerateMode, fixed: Placement[]) {
    this.mode = mode;
    this.teachers = byId(data.teachers);
    this.subjects = byId(data.subjects);
    this.rooms = byId(data.rooms);
    this.relations = data.relations;

    let dayCount = 0;
    DAY_ORDER.forEach((day, index) => {
      const daySlots = lessonSlotsOf(data.timeSlots, day);
      if (daySlots.length) dayCount++;
      const start = this.slots.length;
      daySlots.forEach((slot, i) => {
        this.slots.push(slot);
        this.position.push(i);
        this.dayIndex.push(index);
        this.dayStart.push(start);
        this.dayEnd.push(start + daySlots.length);
      });
    });
    data.teachers.forEach((t) => {
      t.offSlotIds?.forEach((id) => this.off.add(`${t.id}|${id}`));
      t.avoidSlotIds?.forEach((id) => this.avoid.add(`${t.id}|${id}`));
    });
    if (this.slots.length === 0) return;

    const known = new Set(data.classes.map((c) => c.id));
    const units = data.allocations
      .map((allocation) => ({
        allocation,
        lessons: lessonsOf(allocation).filter((l) => known.has(l.classId)),
        hours: allocation.hoursPerWeek,
        parts: null as number[] | null,
      }))
      .filter((u) => u.lessons.length > 0);

    const totals = new Map<string, number>();
    for (const u of units) {
      for (const l of u.lessons) {
        const key = `${l.classId}|${l.subjectId}`;
        totals.set(key, (totals.get(key) || 0) + u.hours);
      }
    }
    // Batas bawaan dilonggarkan bila JP-nya memang tidak muat; batas dari pengguna tidak.
    const limitOf = (l: Lesson, pattern?: number[]) =>
      this.subjects.get(l.subjectId)?.maxHoursPerDay ||
      Math.max(
        pattern?.length ? Math.max(...pattern) : DEFAULT_DAILY_LIMIT[mode],
        Math.ceil((totals.get(`${l.classId}|${l.subjectId}`) || 0) / dayCount)
      );
    const make = (members: typeof units, size: number, locked: boolean): Block => {
      const lessons = members.flatMap((u) => u.lessons);
      return {
        lessons,
        classIds: unique(lessons.map((l) => l.classId)),
        teacherIds: unique(lessons.map((l) => l.teacherId)),
        roomIds: members
          .map((u) => this.subjects.get(u.allocation.subjectId)?.roomId)
          .filter((id): id is string => !!id && this.rooms.has(id)),
        limits: members.flatMap((u) => u.lessons.map((l) => limitOf(l, u.allocation.sessionPattern))),
        size,
        start: -1,
        locked,
        weight: 1,
        patterned: members.some((u) => !!u.allocation.sessionPattern?.length),
      };
    };

    // 1. Kartu tetap (terkunci).
    const slotIndex = new Map(this.slots.map((s, i) => [s.id, i]));
    for (const u of units) {
      const mine = fixed.filter((p) => covers(u.allocation, p));
      const usedPerDay = new Map<number, number>();
      for (const id of unique(mine.map((p) => p.timeSlotId))) {
        const at = slotIndex.get(id);
        if (at === undefined || u.hours === 0) continue;
        const block = make([u], 1, true);
        const taken =
          block.classIds.some((c) => this.classAt.has(`${c}|${at}`)) ||
          block.teacherIds.some((t) => this.teacherAt.has(`${t}|${at}`));
        if (taken) continue;
        this.blocks.push(block);
        this.place(block, at);
        u.hours--;
        usedPerDay.set(this.dayStart[at], (usedPerDay.get(this.dayStart[at]) || 0) + 1);
      }
      if (u.allocation.sessionPattern?.length) {
        const parts = remainingPattern(u.allocation.sessionPattern, Array.from(usedPerDay.values()));
        if (parts.reduce((n, p) => n + p, 0) === u.hours) u.parts = parts;
      }
    }

    // 2. Sisa jam dipecah menjadi sesi.
    const push = (members: typeof units, hours: number) => {
      if (hours <= 0) return;
      const sample = make(members, 1, false);
      const consecutive = sample.teacherIds.map((t) => this.teachers.get(t)?.maxConsecutive || Infinity);
      const size =
        mode === "spread" ? 1 : Math.min(DEFAULT_DAILY_LIMIT[mode], ...sample.limits, ...consecutive);
      const own = members.map((u) => u.parts).find((parts) => parts && parts.reduce((n, p) => n + p, 0) === hours);
      for (const part of own || splitHours(hours, size)) {
        this.blocks.push(make(members, part, false));
      }
      members.forEach((u) => (u.hours -= hours));
    };
    for (const r of data.relations) {
      if (r.type !== "sameTime") continue;
      const members: typeof units = [];
      for (const u of units) {
        if (u.hours === 0 || !r.subjectIds.includes(u.allocation.subjectId)) continue;
        if (!u.lessons.some((l) => r.classIds.includes(l.classId))) continue;
        // Guru atau kelas yang sama mustahil bersamaan; dijadwalkan sendiri.
        const clash = members.some(
          (m) =>
            m.allocation.teacherId === u.allocation.teacherId ||
            m.lessons.some((l) => u.lessons.some((x) => x.classId === l.classId))
        );
        if (!clash) members.push(u);
      }
      if (members.length > 1) push(members, Math.min(...members.map((u) => u.hours)));
    }
    for (const u of units) push([u], u.hours);
  }

  private rivalsOf(type: "notSameDay" | "notAdjacent", l: Lesson): string[] {
    if (this.relations.length === 0) return [];
    const key = `${type}|${l.classId}|${l.subjectId}`;
    let list = this.rivalCache.get(key);
    if (!list) this.rivalCache.set(key, (list = rivals(this.relations, type, l)));
    return list;
  }

  private dayKeys(b: Block, at: number): [Map<string, Set<Block>>, string][] {
    const day = this.dayStart[at];
    return [
      ...b.classIds.map((c): [Map<string, Set<Block>>, string] => [this.classDay, `${c}|${day}`]),
      ...b.teacherIds.map((t): [Map<string, Set<Block>>, string] => [this.teacherDay, `${t}|${day}`]),
      ...b.lessons.map((l): [Map<string, Set<Block>>, string] => [
        this.subjectDay,
        `${l.classId}|${l.subjectId}|${day}`,
      ]),
    ];
  }

  place(b: Block, start: number): void {
    b.start = start;
    for (let i = start; i < start + b.size; i++) {
      for (const c of b.classIds) this.classAt.set(`${c}|${i}`, b);
      for (const t of b.teacherIds) this.teacherAt.set(`${t}|${i}`, b);
      for (const r of b.roomIds) {
        this.roomAt.set(`${r}|${i}`, [...(this.roomAt.get(`${r}|${i}`) || []), b]);
      }
    }
    for (const [map, key] of this.dayKeys(b, start)) {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key)!.add(b);
    }
  }

  remove(b: Block): void {
    for (let i = b.start; i < b.start + b.size; i++) {
      for (const c of b.classIds) this.classAt.delete(`${c}|${i}`);
      for (const t of b.teacherIds) this.teacherAt.delete(`${t}|${i}`);
      for (const r of unique(b.roomIds)) {
        this.roomAt.set(`${r}|${i}`, this.roomAt.get(`${r}|${i}`)!.filter((x) => x !== b));
      }
    }
    for (const [map, key] of this.dayKeys(b, b.start)) map.get(key)!.delete(b);
    b.start = -1;
  }

  /** Apakah slot i dan i+1 bersambung tanpa istirahat? */
  private touching(i: number): boolean {
    return (
      i >= 0 &&
      i + 1 < this.slots.length &&
      this.dayStart[i] === this.dayStart[i + 1] &&
      this.slots[i + 1].slotNumber === this.slots[i].slotNumber + 1
    );
  }

  /** Blok yang harus digusur supaya `b` bisa mulai di `start`; null = mustahil. */
  private evictions(b: Block, start: number): Set<Block> | null {
    const end = start + b.size;
    const day = this.dayStart[start];
    if (end > this.dayEnd[start]) return null;

    for (const l of b.lessons) {
      if (b.size > 1 && this.subjects.get(l.subjectId)?.keepWhole) {
        for (let i = start; i < end - 1; i++) if (!this.touching(i)) return null;
      }
      for (const r of this.relations) {
        if (r.type !== "notAtEdge" || !r.subjectIds.includes(l.subjectId)) continue;
        if (!relationApplies(r, l.classId)) continue;
        if (r.edge !== "last" && start === day) return null;
        if (r.edge !== "first" && end === this.dayEnd[start]) return null;
      }
    }

    const out = new Set<Block>();
    for (let i = start; i < end; i++) {
      for (const t of b.teacherIds) {
        if (this.off.has(`${t}|${this.slots[i].id}`)) return null;
        const busy = this.teacherAt.get(`${t}|${i}`);
        if (busy) out.add(busy);
      }
      for (const c of b.classIds) {
        const busy = this.classAt.get(`${c}|${i}`);
        if (busy) out.add(busy);
      }
    }
    for (const id of unique(b.roomIds)) {
      const capacity = this.rooms.get(id)!.capacity - b.roomIds.filter((r) => r === id).length;
      if (capacity < 0) return null;
      for (let i = start; i < end; i++) {
        const users = (this.roomAt.get(`${id}|${i}`) || []).filter((x) => !out.has(x));
        users.sort((x, y) => Number(x.locked) - Number(y.locked) || x.weight - y.weight);
        while (users.length > capacity) {
          const victim = users.shift()!;
          out.add(victim);
          for (let k = users.length - 1; k >= 0; k--) if (users[k] === victim) users.splice(k, 1);
        }
      }
    }

    const fit = (group: Set<Block> | undefined, limit: number): boolean => {
      const rest = Array.from(group || []).filter((x) => !out.has(x));
      let total = b.size + rest.reduce((n, x) => n + x.size, 0);
      const victims = rest.filter((x) => !x.locked).sort((x, y) => x.weight - y.weight);
      while (total > limit) {
        const victim = victims.shift();
        if (!victim) return false;
        out.add(victim);
        total -= victim.size;
      }
      return true;
    };
    for (const t of b.teacherIds) {
      const teacher = this.teachers.get(t);
      if (teacher?.maxHoursPerDay && !fit(this.teacherDay.get(`${t}|${day}`), teacher.maxHoursPerDay)) {
        return null;
      }
      if (teacher?.maxConsecutive && !this.breakRuns(b, start, t, teacher.maxConsecutive, out)) return null;
    }
    for (let k = 0; k < b.lessons.length; k++) {
      const l = b.lessons[k];
      if (!fit(this.subjectDay.get(`${l.classId}|${l.subjectId}|${day}`), b.limits[k])) return null;
      for (const id of this.rivalsOf("notSameDay", l)) {
        this.subjectDay.get(`${l.classId}|${id}|${day}`)?.forEach((x) => out.add(x));
      }
      for (const id of this.rivalsOf("notAdjacent", l)) {
        const neighbours = [
          this.touching(start - 1) && this.classAt.get(`${l.classId}|${start - 1}`),
          this.touching(end - 1) && this.classAt.get(`${l.classId}|${end}`),
        ];
        for (const x of neighbours) {
          if (x && x.lessons.some((y) => y.classId === l.classId && y.subjectId === id)) out.add(x);
        }
      }
    }

    let blocked = false;
    out.forEach((x) => (blocked = blocked || x.locked));
    return blocked ? null : out;
  }

  /** Gusur tetangga sampai rangkaian mengajar guru tidak melebihi `max`. */
  private breakRuns(b: Block, start: number, teacherId: string, max: number, out: Set<Block>): boolean {
    for (;;) {
      const at = (i: number) => {
        const x = this.teacherAt.get(`${teacherId}|${i}`);
        return x && !out.has(x) ? x : undefined;
      };
      let run = 1;
      let longest = 1;
      for (let i = start; i < start + b.size - 1; i++) {
        run = this.touching(i) ? run + 1 : 1;
        longest = Math.max(longest, run);
      }
      if (longest > max) return false;

      const before: Block[] = [];
      const after: Block[] = [];
      let head = 1;
      while (head < b.size && this.touching(start + head - 1)) head++;
      let tail = 1;
      while (tail < b.size && this.touching(start + b.size - 1 - tail)) tail++;
      let left = 0;
      for (let i = start - 1; this.touching(i) && at(i); i--, left++) before.push(at(i)!);
      let right = 0;
      for (let i = start + b.size; this.touching(i - 1) && at(i); i++, right++) after.push(at(i)!);
      const whole = head === b.size;
      const ok = whole ? left + b.size + right <= max : left + head <= max && tail + right <= max;
      if (ok) return true;
      const pool = unique([...before, ...after]).filter((x) => !x.locked);
      // Utamakan tetangga terdekat dari sisi yang lebih mudah dipindah.
      const nearest = [before[0], after[0]].filter((x): x is Block => !!x && pool.includes(x));
      const victim = (nearest.length ? nearest : pool).sort((x, y) => x.weight - y.weight)[0];
      if (!victim) return false;
      out.add(victim);
    }
  }

  /** Kerapian: makin kecil makin baik. */
  private softCost(b: Block, start: number): number {
    const day = this.dayStart[start];
    // Isi jam awal dulu supaya jam kosong jatuh di akhir hari.
    let cost = this.position[start] * 0.3;
    for (let i = start; i < start + b.size - 1; i++) if (!this.touching(i)) cost += 2;

    const seen = new Set<Block>([b]);
    for (const l of b.lessons) {
      this.subjectDay.get(`${l.classId}|${l.subjectId}|${day}`)?.forEach((x) => {
        if (seen.has(x)) return;
        seen.add(x);
        const adjacent = x.start + x.size === start || start + b.size === x.start;
        if (b.patterned) cost += adjacent ? 10 : 6;
        else if (this.mode === "spread") cost += adjacent ? 4 : 8;
        else cost += adjacent ? 1 : 6;
      });
      if (this.subjects.get(l.subjectId)?.spaceDays) {
        for (const near of [day - 1, this.dayEnd[start]]) {
          if (near < 0 || near >= this.slots.length) continue;
          if (Math.abs(this.dayIndex[near] - this.dayIndex[start]) !== 1) continue;
          if (this.subjectDay.get(`${l.classId}|${l.subjectId}|${this.dayStart[near]}`)?.size) cost += 5;
        }
      }
    }

    for (const t of b.teacherIds) {
      for (let i = start; i < start + b.size; i++) {
        if (this.avoid.has(`${t}|${this.slots[i].id}`)) cost += 6;
      }
      let first = start;
      let last = start + b.size - 1;
      let hours = b.size;
      this.teacherDay.get(`${t}|${day}`)?.forEach((x) => {
        if (x === b) return;
        first = Math.min(first, x.start);
        last = Math.max(last, x.start + x.size - 1);
        hours += x.size;
      });
      const gaps = Math.max(0, last - first + 1 - hours);
      cost += gaps * 0.15;
      const limit = this.teachers.get(t)?.maxGapsPerDay;
      if (limit !== undefined && gaps > limit) cost += (gaps - limit) * 5;
    }
    return cost;
  }

  /** Satu langkah: pasang satu blok, gusur yang menghalangi. */
  step(queue: Block[]): void {
    // Separuh langkah acak, supaya satu blok yang alot tidak menahan antrean lainnya.
    let pick = Math.floor(Math.random() * queue.length);
    const hardest = Math.random() < 0.5;
    for (let i = 0; hardest && i < queue.length; i++) {
      const a = queue[i], b = queue[pick];
      if (a.weight * a.size + Math.random() > b.weight * b.size + Math.random()) pick = i;
    }
    const block = queue.splice(pick, 1)[0];
    // Terlalu sering tergusur: pecah jadi jam tunggal agar lebih mudah masuk.
    const patience = block.patterned ? MAX_PATTERN_EVICTIONS : MAX_EVICTIONS;
    if (block.size > 1 && block.weight > patience) return this.split(block, queue);

    let best = -1, bestCost = Infinity;
    let bestOut: Set<Block> = new Set();
    for (let i = 0; i < this.slots.length; i++) {
      const out = this.evictions(block, i);
      if (!out) continue;
      let cost = this.softCost(block, i) + Math.random();
      out.forEach((x) => (cost += 20 * x.weight * x.size));
      if (cost < bestCost) {
        best = i;
        bestCost = cost;
        bestOut = out;
      }
    }
    if (best === -1) {
      if (block.size > 1) this.split(block, queue);
      return; // jam tunggal tanpa tempat sama sekali: dilaporkan gagal
    }
    bestOut.forEach((x) => {
      this.remove(x);
      x.weight++;
      queue.push(x);
    });
    this.place(block, best);
  }

  private split(block: Block, queue: Block[]): void {
    const parts = Array.from({ length: block.size }, () => ({
      ...block,
      size: 1,
      start: -1,
      weight: 1,
      patterned: false,
    }));
    this.blocks.splice(this.blocks.indexOf(block), 1, ...parts);
    queue.push(...parts);
  }

  /** Geser blok ke tempat kosong yang lebih rapi sampai tidak ada perbaikan. */
  polish(): void {
    for (let round = 0; round < 20; round++) {
      let improved = false;
      for (const b of this.blocks) {
        if (b.locked || b.start === -1) continue;
        const from = b.start;
        this.remove(b);
        let best = from, bestCost = this.softCost(b, from);
        for (let i = 0; i < this.slots.length; i++) {
          if (i === from || this.evictions(b, i)?.size !== 0) continue;
          const cost = this.softCost(b, i);
          if (cost < bestCost - 1e-9) {
            best = i;
            bestCost = cost;
          }
        }
        this.place(b, best);
        if (best !== from) improved = true;
      }
      if (!improved) return;
    }
  }

  placements(): Placement[] {
    return this.blocks.flatMap((b) =>
      b.start === -1
        ? []
        : Array.from({ length: b.size }, (_, i) => this.slots[b.start + i].id).flatMap((timeSlotId) =>
            b.lessons.map((l) => ({ ...l, timeSlotId }))
          )
    );
  }

  quality(): number {
    let cost = 0;
    for (const b of this.blocks) if (b.start !== -1) cost += this.softCost(b, b.start);
    // Jam kosong di tengah hari jauh lebih mengganggu daripada di akhir.
    this.classDay.forEach((blocks) => {
      let last = -1;
      let hours = 0;
      blocks.forEach((b) => {
        last = Math.max(last, this.position[b.start] + b.size - 1);
        hours += b.size;
      });
      cost += 10 * (last + 1 - hours);
    });
    return cost;
  }
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export interface SolveOptions {
  attempts?: number;
  budgetMs?: number;
}

/**
 * Susun jadwal. `fixed` tidak pernah digeser. Percobaan diulang sampai batas
 * waktu; hasil yang dikembalikan selalu yang terbaik.
 */
export async function solve(
  data: EngineData,
  mode: ScheduleGenerateMode,
  fixed: Placement[] = [],
  { attempts: maxAttempts = 25, budgetMs = 6000 }: SolveOptions = {}
): Promise<SolveResult> {
  const startedAt = Date.now();
  const deadline = startedAt + budgetMs;
  let best: Placement[] = [];
  let bestQuality = Infinity;
  let attempts = 0;
  let complete = false;

  while (attempts < maxAttempts && (attempts === 0 || Date.now() < deadline)) {
    // Sudah penuh: sisa percobaan hanya untuk merapikan, jangan membuat pengguna menunggu lama.
    if (complete && Date.now() - startedAt > budgetMs / 3) break;
    attempts++;
    const attempt = new Attempt(data, mode, fixed);
    const queue = attempt.blocks.filter((b) => b.start === -1);
    const maxSteps = queue.length * 25;
    let lastPause = Date.now();

    const record = () => {
      const placed = attempt.placements();
      if (placed.length < best.length) return;
      const quality = attempt.quality();
      if (placed.length > best.length || quality < bestQuality) {
        best = placed;
        bestQuality = quality;
      }
    };

    let fewest = Infinity;
    for (let n = 0; queue.length > 0 && n < maxSteps; n++) {
      attempt.step(queue);
      const left = queue.reduce((total, b) => total + b.size, 0);
      if (left < fewest) {
        fewest = left;
        if (left < 12) record();
      }
      if (Date.now() - lastPause > 40) {
        await pause(); // jaga tampilan tetap responsif
        lastPause = Date.now();
        if (Date.now() > deadline) break;
      }
    }
    if (queue.length === 0) attempt.polish();
    record();
    if (remainingHours(data.allocations, best).length === 0) complete = true;
    await pause();
  }

  return { placements: best, unplaced: remainingHours(data.allocations, best), attempts };
}

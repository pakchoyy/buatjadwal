/**
 * Mesin jadwal: satu sumber aturan bentrok untuk generator dan papan manual.
 * Murni (tanpa localStorage/DOM) supaya bisa dites langsung dengan `npm test`.
 */

import type {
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
}

/** Satu jam pelajaran yang menempati (atau akan menempati) satu slot. */
export interface Lesson {
  classId: string;
  teacherId: string;
  subjectId: string;
}

export interface Placement extends Lesson {
  timeSlotId: string;
}

export interface SolveResult {
  placements: Placement[];
  unplaced: { allocation: TeachingAllocation; hours: number }[];
  attempts: number;
}

export interface SlotCheck {
  level: "ok" | "warning" | "conflict";
  reasons: string[];
}

/** Batas JP mapel yang sama per hari bila mapel tidak punya batas sendiri. */
const DEFAULT_DAILY_LIMIT: Record<ScheduleGenerateMode, number> = {
  spread: 2,
  compact: 2,
  block: 3,
};

export function lessonKey(l: Lesson): string {
  return `${l.classId}|${l.teacherId}|${l.subjectId}`;
}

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
  const teacher = data.teachers.find((t) => t.id === lesson.teacherId);
  const subject = data.subjects.find((s) => s.id === lesson.subjectId);
  const teacherName = teacher?.name || "Guru";

  if (slot.isBreak) conflicts.push(`Slot ini untuk ${slot.activityLabel || "istirahat"}`);

  const sameTime = others.filter((e) => e.timeSlotId === slot.id);
  if (sameTime.some((e) => e.classId === lesson.classId)) {
    conflicts.push(`${className(lesson.classId)} sudah ada pelajaran di jam ini`);
  }
  const busy = sameTime.find(
    (e) => e.teacherId === lesson.teacherId && e.classId !== lesson.classId
  );
  if (busy) conflicts.push(`${teacherName} sedang mengajar di ${className(busy.classId)}`);
  if (teacher?.offSlotIds?.includes(slot.id)) {
    conflicts.push(`${teacherName} tidak bisa mengajar di jam ini`);
  }

  const room = data.rooms.find((r) => r.id === subject?.roomId);
  if (room) {
    const used = sameTime.filter(
      (e) =>
        e.classId !== lesson.classId &&
        data.subjects.find((s) => s.id === e.subjectId)?.roomId === room.id
    ).length;
    if (used >= room.capacity) conflicts.push(`${room.name} sudah terpakai penuh`);
  }

  const dayIds = new Set(data.timeSlots.filter((s) => s.day === slot.day).map((s) => s.id));
  const sameDay = others.filter((e) => dayIds.has(e.timeSlotId));
  if (teacher?.maxHoursPerDay) {
    const hours = sameDay.filter((e) => e.teacherId === teacher.id).length + 1;
    if (hours > teacher.maxHoursPerDay) {
      warnings.push(`${teacherName} jadi ${hours} JP hari itu (batas ${teacher.maxHoursPerDay})`);
    }
  }
  if (subject?.maxHoursPerDay) {
    const hours =
      sameDay.filter((e) => e.classId === lesson.classId && e.subjectId === subject.id).length + 1;
    if (hours > subject.maxHoursPerDay) {
      warnings.push(`${subject.name} jadi ${hours} JP hari itu (batas ${subject.maxHoursPerDay})`);
    }
  }

  if (conflicts.length) return { level: "conflict", reasons: conflicts };
  if (warnings.length) return { level: "warning", reasons: warnings };
  return { level: "ok", reasons: [] };
}

/** Periksa seluruh jadwal: bentrok, pelanggaran batas, dan kartu tanpa alokasi. */
export function verifySchedule(
  data: EngineData,
  entries: ScheduleEntry[]
): { conflicts: string[]; warnings: string[] } {
  const conflicts = new Set<string>();
  const warnings = new Set<string>();
  const slots = byId(data.timeSlots);
  const classes = byId(data.classes);
  const subjects = byId(data.subjects);
  const quota = new Map<string, number>();
  for (const a of data.allocations) {
    quota.set(lessonKey(a), (quota.get(lessonKey(a)) || 0) + a.hoursPerWeek);
  }

  for (const entry of entries) {
    if (!entry.teacherId || !entry.subjectId) continue;
    const lesson = entry as Lesson;
    const label = `${classes.get(entry.classId)?.name || "?"} ${subjects.get(entry.subjectId)?.name || "?"}`;
    const slot = slots.get(entry.timeSlotId);
    if (!slot) {
      conflicts.add(`${label}: slot waktunya sudah dihapus`);
      continue;
    }
    const check = checkSlot(data, entries.filter((e) => e !== entry), lesson, slot);
    const target = check.level === "conflict" ? conflicts : warnings;
    check.reasons.forEach((reason) => target.add(`${label}, jam ${slot.slotNumber}: ${reason}`));

    const left = (quota.get(lessonKey(lesson)) || 0) - 1;
    quota.set(lessonKey(lesson), left);
    if (left < 0) warnings.add(`${label}: melebihi atau tidak ada di Alokasi Mengajar`);
  }
  return { conflicts: Array.from(conflicts), warnings: Array.from(warnings) };
}

/** JP yang belum terpasang per alokasi. */
export function remainingHours(
  allocations: TeachingAllocation[],
  entries: Partial<Lesson>[]
): { allocation: TeachingAllocation; hours: number }[] {
  const placed = new Map<string, number>();
  for (const e of entries) {
    const key = lessonKey(e as Lesson);
    placed.set(key, (placed.get(key) || 0) + 1);
  }
  return allocations
    .map((allocation) => ({
      allocation,
      hours: allocation.hoursPerWeek - (placed.get(lessonKey(allocation)) || 0),
    }))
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
  const sum = (list: TeachingAllocation[]) => list.reduce((n, a) => n + a.hoursPerWeek, 0);

  groupBy(data.allocations, (a) => a.classId).forEach((list, id) => {
    const name = data.classes.find((c) => c.id === id)?.name;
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

  groupBy(data.allocations, (a) => `${a.classId}|${a.subjectId}`).forEach((list) => {
    const subject = data.subjects.find((s) => s.id === list[0].subjectId);
    const name = data.classes.find((c) => c.id === list[0].classId)?.name;
    const limit = subject?.maxHoursPerDay;
    if (!limit || !name) return;
    const capacity = days.reduce((n, slots) => n + Math.min(limit, slots.length), 0);
    if (sum(list) > capacity) {
      problems.push(`${subject.name} di ${name} ${sum(list)} JP, dengan batas ${limit} JP/hari hanya muat ${capacity} JP.`);
    }
  });
  return problems;
}

// ==================== SOLVER ====================

/** Blok yang tergusur lebih dari ini dipecah menjadi jam tunggal. */
const MAX_EVICTIONS = 15;

interface Block extends Lesson {
  size: number;
  start: number; // indeks slot pelajaran, -1 = belum terpasang
  locked: boolean;
  weight: number; // naik setiap kali tergusur, supaya tidak berputar-putar
  roomId?: string;
  dailyLimit: number;
}

/** 5 JP dengan maksimal 3 menjadi [3, 2]; 4 JP menjadi [2, 2]. */
export function splitHours(hours: number, max: number): number[] {
  const count = Math.ceil(hours / max);
  return Array.from({ length: count }, (_, i) =>
    Math.floor(hours / count) + (i < hours % count ? 1 : 0)
  );
}

class Attempt {
  blocks: Block[] = [];
  slots: TimeSlot[];
  /** Posisi jam di harinya, 0 = jam pelajaran pertama. */
  private position: number[] = [];
  private dayStart: number[] = [];
  private dayEnd: number[] = [];
  private classAt = new Map<string, Block>();
  private teacherAt = new Map<string, Block>();
  private roomAt = new Map<string, Block[]>();
  private teacherDay = new Map<string, Set<Block>>();
  private subjectDay = new Map<string, Set<Block>>();
  private off = new Set<string>();
  private teachers: Map<string, Teacher>;
  private rooms: Map<string, Room>;
  private mode: ScheduleGenerateMode;

  constructor(data: EngineData, mode: ScheduleGenerateMode, fixed: Placement[]) {
    this.mode = mode;
    this.teachers = byId(data.teachers);
    this.rooms = byId(data.rooms);
    const classes = byId(data.classes);
    const subjects = byId(data.subjects);

    const days = Array.from(groupBy(data.timeSlots.filter((s) => !s.isBreak), (s) => s.day).values());
    this.slots = [];
    for (const day of days) {
      const start = this.slots.length;
      day.sort((a, b) => a.slotNumber - b.slotNumber).forEach((slot, i) => {
        this.slots.push(slot);
        this.position.push(i);
        this.dayStart.push(start);
        this.dayEnd.push(start + day.length);
      });
    }
    data.teachers.forEach((t) => t.offSlotIds?.forEach((id) => this.off.add(`${t.id}|${id}`)));

    const totals = new Map<string, number>();
    for (const a of data.allocations) {
      const key = `${a.classId}|${a.subjectId}`;
      totals.set(key, (totals.get(key) || 0) + a.hoursPerWeek);
    }
    const slotIndex = new Map(this.slots.map((s, i) => [s.id, i]));
    const fixedByLesson = groupBy(fixed, lessonKey);

    for (const a of data.allocations) {
      if (!classes.has(a.classId)) continue;
      const subject = subjects.get(a.subjectId);
      // Batas bawaan dilonggarkan bila JP-nya memang tidak muat; batas dari pengguna tidak.
      const dailyLimit =
        subject?.maxHoursPerDay ||
        Math.max(
          DEFAULT_DAILY_LIMIT[mode],
          Math.ceil((totals.get(`${a.classId}|${a.subjectId}`) || 0) / Math.max(days.length, 1))
        );
      const base = {
        classId: a.classId,
        teacherId: a.teacherId,
        subjectId: a.subjectId,
        roomId: subject?.roomId && this.rooms.has(subject.roomId) ? subject.roomId : undefined,
        dailyLimit,
        weight: 1,
      };

      let hours = a.hoursPerWeek;
      for (const p of fixedByLesson.get(lessonKey(a)) || []) {
        const at = slotIndex.get(p.timeSlotId);
        if (hours === 0 || at === undefined) continue;
        if (this.classAt.has(`${a.classId}|${at}`) || this.teacherAt.has(`${a.teacherId}|${at}`)) continue;
        const block: Block = { ...base, size: 1, start: -1, locked: true };
        this.blocks.push(block);
        this.place(block, at);
        hours--;
      }
      if (hours > 0) {
        const size = mode === "spread" ? 1 : Math.min(dailyLimit, DEFAULT_DAILY_LIMIT[mode]);
        for (const part of splitHours(hours, size)) {
          this.blocks.push({ ...base, size: part, start: -1, locked: false });
        }
      }
    }
  }

  private dayKeys(b: Block, at: number): [string, string] {
    const day = this.dayStart[at];
    return [`${b.teacherId}|${day}`, `${b.classId}|${b.subjectId}|${day}`];
  }

  place(b: Block, start: number): void {
    b.start = start;
    for (let i = start; i < start + b.size; i++) {
      this.classAt.set(`${b.classId}|${i}`, b);
      this.teacherAt.set(`${b.teacherId}|${i}`, b);
      if (b.roomId) {
        const key = `${b.roomId}|${i}`;
        this.roomAt.set(key, [...(this.roomAt.get(key) || []), b]);
      }
    }
    const [t, s] = this.dayKeys(b, start);
    if (!this.teacherDay.has(t)) this.teacherDay.set(t, new Set());
    if (!this.subjectDay.has(s)) this.subjectDay.set(s, new Set());
    this.teacherDay.get(t)!.add(b);
    this.subjectDay.get(s)!.add(b);
  }

  remove(b: Block): void {
    for (let i = b.start; i < b.start + b.size; i++) {
      this.classAt.delete(`${b.classId}|${i}`);
      this.teacherAt.delete(`${b.teacherId}|${i}`);
      if (b.roomId) {
        const key = `${b.roomId}|${i}`;
        this.roomAt.set(key, this.roomAt.get(key)!.filter((x) => x !== b));
      }
    }
    const [t, s] = this.dayKeys(b, b.start);
    this.teacherDay.get(t)!.delete(b);
    this.subjectDay.get(s)!.delete(b);
    b.start = -1;
  }

  /** Blok yang harus digusur supaya `b` bisa mulai di `start`; null = mustahil. */
  private evictions(b: Block, start: number): Set<Block> | null {
    if (start + b.size > this.dayEnd[start]) return null;
    const out = new Set<Block>();
    const room = b.roomId ? this.rooms.get(b.roomId) : undefined;

    for (let i = start; i < start + b.size; i++) {
      if (this.off.has(`${b.teacherId}|${this.slots[i].id}`)) return null;
      const c = this.classAt.get(`${b.classId}|${i}`);
      const t = this.teacherAt.get(`${b.teacherId}|${i}`);
      if (c) out.add(c);
      if (t) out.add(t);
      if (room) {
        const users = (this.roomAt.get(`${b.roomId}|${i}`) || []).filter((x) => !out.has(x));
        users.sort((x, y) => Number(x.locked) - Number(y.locked) || x.weight - y.weight);
        for (let over = users.length - room.capacity + 1; over > 0; over--) {
          const victim = users.shift();
          if (!victim) return null;
          out.add(victim);
        }
      }
    }

    const [t, s] = this.dayKeys(b, start);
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
    const teacherLimit = this.teachers.get(b.teacherId)?.maxHoursPerDay;
    if (teacherLimit && !fit(this.teacherDay.get(t), teacherLimit)) return null;
    if (!fit(this.subjectDay.get(s), b.dailyLimit)) return null;

    for (const x of Array.from(out)) if (x.locked) return null;
    return out;
  }

  /** Kerapian: makin kecil makin baik. */
  private softCost(b: Block, start: number): number {
    // Isi jam awal dulu supaya jam kosong jatuh di akhir hari.
    let cost = this.position[start] * 0.3;
    for (let i = start + 1; i < start + b.size; i++) {
      if (this.slots[i].slotNumber !== this.slots[i - 1].slotNumber + 1) cost += 2; // terpotong istirahat
    }
    const same = this.subjectDay.get(this.dayKeys(b, start)[1]);
    same?.forEach((x) => {
      if (x === b) return;
      const touching = x.start + x.size === start || start + b.size === x.start;
      if (this.mode === "spread") cost += touching ? 4 : 8;
      else cost += touching ? 1 : 6;
    });
    return cost;
  }

  /** Satu langkah: pasang blok tersulit, gusur yang menghalangi. */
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
    if (block.size > 1 && block.weight > MAX_EVICTIONS) return this.split(block, queue);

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
    const parts = Array.from({ length: block.size }, () => ({ ...block, size: 1, start: -1, weight: 1 }));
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
        : Array.from({ length: b.size }, (_, i) => ({
            classId: b.classId,
            teacherId: b.teacherId,
            subjectId: b.subjectId,
            timeSlotId: this.slots[b.start + i].id,
          }))
    );
  }

  quality(): number {
    let cost = 0;
    const byClassDay = new Map<string, number[]>();
    for (const b of this.blocks) {
      if (b.start === -1) continue;
      cost += this.softCost(b, b.start);
      const key = `${b.classId}|${this.dayStart[b.start]}`;
      const list = byClassDay.get(key) || [];
      for (let i = 0; i < b.size; i++) list.push(this.position[b.start + i]);
      byClassDay.set(key, list);
    }
    // Jam kosong di tengah hari jauh lebih mengganggu daripada di akhir.
    byClassDay.forEach((list) => (cost += 10 * (Math.max(...list) + 1 - list.length)));
    return cost;
  }
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Susun jadwal. `fixed` tidak pernah digeser. Percobaan diulang sampai batas
 * waktu; hasil yang dikembalikan selalu yang terbaik.
 */
export async function solve(
  data: EngineData,
  mode: ScheduleGenerateMode,
  fixed: Placement[] = [],
  budgetMs = 4000
): Promise<SolveResult> {
  const MAX_ATTEMPTS = 25;
  const startedAt = Date.now();
  const deadline = startedAt + budgetMs;
  let best: Placement[] = [];
  let bestQuality = Infinity;
  let attempts = 0;
  let complete = false;

  while (attempts < MAX_ATTEMPTS && (attempts === 0 || Date.now() < deadline)) {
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

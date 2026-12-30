/**
 * Penghubung antara data tersimpan (LocalDB) dan mesin jadwal.
 * Aturan bentrok dan algoritma ada di schedule-engine.ts.
 */

import { LocalDB } from "./db";
import {
  EngineData,
  Placement,
  QualityScore,
  SolveOptions,
  checkSlot,
  classesOf,
  diagnose,
  remainingHours,
  scoreSchedule,
  solve,
  verifySchedule,
} from "./schedule-engine";
import { ScheduleEntry, ScheduleGenerateMode } from "./types";
import { generateId } from "./utils";

export interface ScheduleResult {
  success: boolean;
  message: string;
  stats: {
    totalTickets: number;
    successfullyScheduled: number;
    failed: number;
  };
  failedTickets: {
    teacherName: string;
    subjectName: string;
    className: string;
    remainingHours: number;
  }[];
  problems: string[];
  quality: QualityScore;
}

export type GenerateEffort = "fast" | "normal" | "max";

/** Batas percobaan dan waktu; yang tercapai lebih dulu yang berlaku. */
export const EFFORTS: Record<GenerateEffort, Required<SolveOptions>> = {
  fast: { attempts: 12, budgetMs: 4000 },
  normal: { attempts: 25, budgetMs: 9000 },
  max: { attempts: 45, budgetMs: 24000 },
};

export function loadEngineData(schoolId: string): EngineData {
  return {
    timeSlots: LocalDB.listTimeSlots(schoolId),
    classes: LocalDB.listClasses(schoolId),
    teachers: LocalDB.listTeachers(schoolId),
    subjects: LocalDB.listSubjects(schoolId),
    rooms: LocalDB.listRooms(schoolId),
    allocations: LocalDB.listTeachingAllocations(schoolId),
    relations: LocalDB.listRelations(schoolId),
  };
}

function toEntry(schoolId: string, placement: Placement): ScheduleEntry {
  const now = Date.now();
  return { id: generateId(), schoolId, ...placement, createdAt: now, updatedAt: now };
}

const cellKey = (e: { timeSlotId: string; classId: string }) => `${e.timeSlotId}|${e.classId}`;

/** Susun ulang jadwal. Kartu yang dikunci tetap di tempatnya. */
export async function generateSchedule(
  schoolId: string,
  mode: ScheduleGenerateMode = "spread",
  effort: GenerateEffort = "normal"
): Promise<ScheduleResult> {
  const data = loadEngineData(schoolId);
  const locked = getAllScheduleEntries(schoolId).filter((e) => e.locked);
  const { placements, unplaced, attempts } = await solve(
    data,
    mode,
    locked as Placement[],
    EFFORTS[effort]
  );

  const lockedByCell = new Map(locked.map((e) => [cellKey(e), e]));
  const entries = placements.map((p) => {
    const kept = lockedByCell.get(cellKey(p));
    return kept && kept.teacherId === p.teacherId && kept.subjectId === p.subjectId
      ? kept
      : toEntry(schoolId, p);
  });
  saveScheduleEntries(schoolId, entries);

  const failed = unplaced.reduce((n, u) => n + u.hours * classesOf(u.allocation).length, 0);
  const placed = placements.length;
  const problems = diagnose(data);
  return {
    success: failed === 0 && placed > 0,
    message:
      placed === 0
        ? problems[0] || "Tidak ada jam pelajaran yang bisa dijadwalkan."
        : failed === 0
          ? `Jadwal berhasil dibuat! ${placed} jam pelajaran terjadwal.`
          : `Jadwal terbaik dari ${attempts} percobaan: ${placed} dari ${placed + failed} jam terjadwal, ${failed} jam belum terpasang.`,
    stats: { totalTickets: placed + failed, successfullyScheduled: placed, failed },
    failedTickets: unplaced.map(({ allocation, hours }) => ({
      teacherName: data.teachers.find((t) => t.id === allocation.teacherId)?.name || "Unknown",
      subjectName: data.subjects.find((s) => s.id === allocation.subjectId)?.name || "Unknown",
      className: classesOf(allocation)
        .map((id) => data.classes.find((c) => c.id === id)?.name || "Unknown")
        .join(" + "),
      remainingHours: hours,
    })),
    problems,
    quality: scoreSchedule(data, entries, verifySchedule(data, entries)),
  };
}

/** Pasang sisa jam ke tempat kosong tanpa menggeser kartu yang sudah ada. */
export async function fillRemaining(
  schoolId: string,
  data: EngineData,
  entries: ScheduleEntry[]
): Promise<ScheduleEntry[]> {
  // "block" memakai batas harian paling longgar, jadi jadwal dari mode apa pun bisa dilengkapi.
  const { placements } = await solve(data, "block", entries as Placement[], {
    budgetMs: 2000,
  });
  const result = [...entries];
  const left = new Map(remainingHours(data.allocations, entries).map((r) => [r.allocation.id, r.hours]));
  const existing = new Set(entries.map(cellKey));
  for (const p of placements) {
    const allocation = data.allocations.find(
      (a) =>
        a.classId === p.classId && a.teacherId === p.teacherId && a.subjectId === p.subjectId
    );
    const slot = data.timeSlots.find((s) => s.id === p.timeSlotId);
    if (!allocation || !slot || !left.get(allocation.id) || existing.has(cellKey(p))) continue;
    // Kelas gabungan dipasang sekaligus atau tidak sama sekali.
    const session = classesOf(allocation).map((classId) => ({ ...p, classId }));
    if (session.some((s) => checkSlot(data, result, s, slot).level === "conflict")) continue;
    result.push(...session.map((s) => toEntry(schoolId, s)));
    left.set(allocation.id, left.get(allocation.id)! - 1);
  }
  return result;
}

export function saveScheduleEntries(schoolId: string, entries: ScheduleEntry[]): void {
  const others = LocalDB.get<ScheduleEntry>("jadwal_scheduleEntries").filter(
    (e) => e.schoolId !== schoolId
  );
  LocalDB.set("jadwal_scheduleEntries", [...others, ...entries]);
}

/**
 * Helper: Get schedule entries by class
 */
export function getScheduleByClass(schoolId: string, classId: string): ScheduleEntry[] {
  const entries = LocalDB.get<ScheduleEntry>("jadwal_scheduleEntries");
  return entries.filter((e) => e.schoolId === schoolId && e.classId === classId);
}

/**
 * Helper: Get schedule entries by teacher
 */
export function getScheduleByTeacher(schoolId: string, teacherId: string): ScheduleEntry[] {
  const entries = LocalDB.get<ScheduleEntry>("jadwal_scheduleEntries");
  return entries.filter((e) => e.schoolId === schoolId && e.teacherId === teacherId);
}

/**
 * Helper: Get all schedule entries for school
 */
export function getAllScheduleEntries(schoolId: string): ScheduleEntry[] {
  const entries = LocalDB.get<ScheduleEntry>("jadwal_scheduleEntries");
  return entries.filter((e) => e.schoolId === schoolId);
}

/**
 * Helper: Clear schedule for school
 */
export function clearSchedule(schoolId: string): void {
  const entries = LocalDB.get<ScheduleEntry>("jadwal_scheduleEntries");
  const filtered = entries.filter((e) => e.schoolId !== schoolId);
  LocalDB.set("jadwal_scheduleEntries", filtered);
}

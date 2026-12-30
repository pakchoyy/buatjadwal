/**
 * Board Page - atur jadwal manual: geser, tukar, kunci, undo, pasang sisa jam
 */

"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Lock, LockOpen, PackageOpen, Redo2, Sparkles, Undo2, X } from "lucide-react";
import QualityPanel from "@/components/generate/QualityPanel";
import Button from "@/components/ui/Button";
import Select from "@/components/ui/Select";
import { autoSave } from "@/lib/auto-save";
import { LocalDB } from "@/lib/db";
import {
  EngineData,
  Lesson,
  SlotCheck,
  checkSlot,
  classesOf,
  jointClasses,
  remainingHours,
  scoreSchedule,
  sessionOf,
  verifySchedule,
} from "@/lib/schedule-engine";
import {
  fillRemaining,
  getAllScheduleEntries,
  loadEngineData,
  saveScheduleEntries,
} from "@/lib/scheduler";
import { DAYS, DAY_LABELS, Day, ScheduleEntry, TimeSlot } from "@/lib/types";
import { generateId, getBreakLabel, getVisibleSlotNumbers } from "@/lib/utils";

/** Kartu yang sedang dipegang: dari papan (punya entry) atau dari sisa jam. */
interface Held extends Lesson {
  entryId?: string;
  classIds: string[]; // lebih dari satu untuk kelas gabungan
}

const COLORS = [
  "bg-sky-100 text-sky-950",
  "bg-amber-100 text-amber-950",
  "bg-emerald-100 text-emerald-950",
  "bg-rose-100 text-rose-950",
  "bg-violet-100 text-violet-950",
  "bg-lime-100 text-lime-950",
  "bg-orange-100 text-orange-950",
  "bg-cyan-100 text-cyan-950",
  "bg-fuchsia-100 text-fuchsia-950",
  "bg-stone-200 text-stone-950",
];

const TARGET_STYLE: Record<SlotCheck["level"], string> = {
  ok: "ring-2 ring-inset ring-emerald-600",
  warning: "ring-2 ring-inset ring-amber-500",
  conflict: "opacity-40",
};

interface CellProps {
  classId: string;
  slot: TimeSlot;
  entry?: ScheduleEntry;
  title: string;
  subtitle: string;
  label: string;
  color: string;
  selected: boolean;
  dimmed: boolean;
  target?: SlotCheck["level"];
  wide: boolean;
  onPress: (classId: string, slotId: string, entry?: ScheduleEntry) => void;
  onHold: (entry: ScheduleEntry) => void;
  onDropAt: (classId: string, slotId: string) => void;
}

const Cell = memo(function Cell({
  classId, slot, entry, title, subtitle, label, color, selected, dimmed, target, wide, onPress, onHold, onDropAt,
}: CellProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      title={label}
      draggable={!!entry && !entry.locked}
      onDragStart={(e) => {
        if (!entry) return;
        e.dataTransfer.setData("text/plain", entry.id);
        onHold(entry);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDropAt(classId, slot.id);
      }}
      onClick={() => onPress(classId, slot.id, entry)}
      className={`relative flex h-12 w-full flex-col items-center justify-center overflow-hidden rounded-md px-1 text-xs leading-tight focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
        wide ? "min-w-[6rem]" : "min-w-[3.25rem]"
      } ${dimmed ? "opacity-20" : ""} ${entry ? color : "bg-gray-50 hover:bg-gray-100"} ${
        selected ? "outline outline-[3px] -outline-offset-2 outline-blue-700" : target ? TARGET_STYLE[target] : ""
      }`}
    >
      {entry && (
        <>
          <span className="max-w-full truncate font-bold">{title}</span>
          <span className="max-w-full truncate">{subtitle}</span>
          {entry.locked && <Lock size={11} className="absolute right-0.5 top-0.5" aria-hidden />}
        </>
      )}
    </button>
  );
});

export default function BoardPage() {
  const [schoolId, setSchoolId] = useState("");
  const [data, setData] = useState<EngineData | null>(null);
  const [entries, setEntries] = useState<ScheduleEntry[]>([]);
  const [past, setPast] = useState<ScheduleEntry[][]>([]);
  const [future, setFuture] = useState<ScheduleEntry[][]>([]);
  const [held, setHeld] = useState<Held | null>(null);
  const [notice, setNotice] = useState("");
  const [view, setView] = useState("all"); // "all" atau id kelas
  const [focusTeacherId, setFocusTeacherId] = useState("");
  const [isFilling, setIsFilling] = useState(false);

  useEffect(() => {
    const school = LocalDB.getSchool();
    if (!school) return;
    setSchoolId(school.id);
    setData(loadEngineData(school.id));
    setEntries(getAllScheduleEntries(school.id));
  }, []);

  const store = useCallback(
    (next: ScheduleEntry[]): boolean => {
      try {
        saveScheduleEntries(schoolId, next);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "Gagal menyimpan perubahan");
        return false;
      }
      autoSave(() => {}); // perbarui ringkasan proyek dan indikator "tersimpan"
      setEntries(next);
      setHeld(null);
      return true;
    },
    [schoolId]
  );

  const commit = useCallback(
    (next: ScheduleEntry[], message = "") => {
      if (!store(next)) return;
      setPast((p) => [...p.slice(-49), entries]);
      setFuture([]);
      setNotice(message);
    },
    [entries, store]
  );

  const undo = useCallback(() => {
    if (past.length === 0 || !store(past[past.length - 1])) return;
    setFuture((f) => [entries, ...f]);
    setPast((p) => p.slice(0, -1));
    setNotice("Perubahan dibatalkan");
  }, [entries, past, store]);

  const redo = useCallback(() => {
    if (future.length === 0 || !store(future[0])) return;
    setPast((p) => [...p, entries]);
    setFuture((f) => f.slice(1));
    setNotice("Perubahan diulangi");
  }, [entries, future, store]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isFilling) return;
      if (e.key === "Escape") setHeld(null);
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (key === "y" || (key === "z" && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, isFilling]);

  const lookup = useMemo(
    () => ({
      teacher: new Map(data?.teachers.map((t) => [t.id, t])),
      subject: new Map(data?.subjects.map((s, i) => [s.id, { ...s, color: COLORS[i % COLORS.length] }])),
      slot: new Map(data?.timeSlots.map((s) => [s.id, s])),
      className: new Map(data?.classes.map((c) => [c.id, c.name])),
    }),
    [data]
  );
  const byCell = useMemo(
    () => new Map(entries.map((e) => [`${e.timeSlotId}|${e.classId}`, e])),
    [entries]
  );
  const report = useMemo(
    () => (data ? verifySchedule(data, entries) : { conflicts: [], warnings: [] }),
    [data, entries]
  );
  const quality = useMemo(
    () => data && scoreSchedule(data, entries, report),
    [data, entries, report]
  );
  const leftovers = useMemo(
    () => (data ? remainingHours(data.allocations, entries) : []),
    [data, entries]
  );

  /**
   * Hasil bila kartu `card` ditaruh di slot. Kelas gabungan bergerak bersama, dan
   * kartu yang ada di sana bertukar ke tempat asal.
   */
  const preview = useCallback(
    (card: Held, slotId: string): { check: SlotCheck; next: ScheduleEntry[] } => {
      const fail = (reason: string) => ({
        check: { level: "conflict" as const, reasons: [reason] },
        next: entries,
      });
      const slot = lookup.slot.get(slotId);
      if (!data || !slot) return fail("Slot tidak ditemukan");

      const source = entries.find((e) => e.id === card.entryId);
      const moving = source ? sessionOf(data, entries, source) : [];
      const occupants = Array.from(
        new Set(
          card.classIds
            .map((id) => byCell.get(`${slotId}|${id}`))
            .filter((e): e is ScheduleEntry => !!e && !moving.includes(e))
            .flatMap((e) => sessionOf(data, entries, e))
        )
      );
      if (occupants.some((e) => e.locked)) return fail("Kartu di jam ini terkunci");

      const now = Date.now();
      const next = entries.filter((e) => !moving.includes(e) && !occupants.includes(e));
      const reasons = new Set<string>();
      /** Taruh satu kartu; mengembalikan alasan bila bentrok. */
      const put = (entry: ScheduleEntry, target: TimeSlot): string | undefined => {
        const check = checkSlot(data, next, entry as Lesson, target);
        if (check.level === "conflict") return check.reasons[0];
        check.reasons.forEach((r) => reasons.add(r));
        next.push(entry);
      };

      for (const classId of card.classIds) {
        const own = moving.find((e) => e.classId === classId);
        const problem = put(
          own
            ? { ...own, timeSlotId: slotId, updatedAt: now }
            : {
                id: generateId(),
                schoolId,
                timeSlotId: slotId,
                classId,
                teacherId: card.teacherId,
                subjectId: card.subjectId,
                createdAt: now,
                updatedAt: now,
              },
          slot
        );
        if (problem) return fail(problem);
      }
      // Kartu lama bertukar tempat; bila kartu datang dari sisa jam, ia kembali ke sisa.
      const sourceSlot = source && lookup.slot.get(source.timeSlotId);
      if (sourceSlot) {
        for (const e of occupants) {
          const problem = put({ ...e, timeSlotId: sourceSlot.id, updatedAt: now }, sourceSlot);
          if (problem) return fail(`Tidak bisa ditukar: ${problem}`);
        }
      }
      const list = Array.from(reasons);
      return { check: { level: list.length ? "warning" : "ok", reasons: list }, next };
    },
    [byCell, data, entries, lookup, schoolId]
  );

  const targets = useMemo(() => {
    const result = new Map<string, SlotCheck["level"]>();
    if (held && data) {
      for (const slot of data.timeSlots) {
        if (!slot.isBreak) result.set(slot.id, preview(held, slot.id).check.level);
      }
    }
    return result;
  }, [data, held, preview]);

  const hold = useCallback(
    (entry: ScheduleEntry) => {
      if (!data || !entry.teacherId || !entry.subjectId) return;
      setNotice("");
      setHeld({
        entryId: entry.id,
        classId: entry.classId,
        teacherId: entry.teacherId,
        subjectId: entry.subjectId,
        classIds: jointClasses(data, entry as Lesson),
      });
    },
    [data]
  );

  const dropAt = useCallback(
    (classId: string, slotId: string) => {
      if (!held) return;
      const source = entries.find((e) => e.id === held.entryId);
      if (source?.locked) return setNotice("Kartu terkunci. Buka kuncinya dulu untuk memindahkan.");
      if (!held.classIds.includes(classId)) {
        return setNotice(`Kartu ini milik kelas ${lookup.className.get(held.classId)}, tidak bisa pindah kelas.`);
      }
      if (source?.timeSlotId === slotId) return;
      const { check, next } = preview(held, slotId);
      if (check.level === "conflict") return setNotice(check.reasons.join(". "));
      commit(next, check.reasons.length ? `Dipindah dengan catatan: ${check.reasons.join(". ")}` : "");
    },
    [commit, entries, held, lookup, preview]
  );

  const press = useCallback(
    (classId: string, slotId: string, entry?: ScheduleEntry) => {
      if (isFilling) return;
      if (held?.entryId && held.entryId === entry?.id) return setHeld(null);
      // Kartu di kelas lain: ganti pegangan, bukan memindahkan.
      if (entry && (!held || !held.classIds.includes(classId))) return hold(entry);
      if (held) dropAt(classId, slotId);
    },
    [dropAt, held, hold, isFilling]
  );

  const drop = useCallback(
    (classId: string, slotId: string) => {
      if (!isFilling) dropAt(classId, slotId);
    },
    [dropAt, isFilling]
  );

  if (!data || data.classes.length === 0 || data.allocations.length === 0) {
    return (
      <div className="p-12 text-center text-gray-600">
        <p>Belum ada kelas atau alokasi mengajar untuk diatur.</p>
        <Link href="/teaching-allocations" className="mt-2 inline-block font-semibold text-teal-700 underline">
          Isi Alokasi Mengajar
        </Link>
      </div>
    );
  }

  const days = DAYS.filter((day) => data.timeSlots.some((s) => s.day === day && !s.isBreak));
  const slotsOf = (day: Day) =>
    data.timeSlots
      .filter((s) => s.day === day && (!s.isBreak || s.activityLabel))
      .sort((a, b) => a.slotNumber - b.slotNumber);
  const classes = [...data.classes].sort((a, b) =>
    a.name.localeCompare(b.name, "id", { numeric: true })
  );
  const heldEntry = held && entries.find((e) => e.id === held.entryId);
  const heldGroup = heldEntry ? sessionOf(data, entries, heldEntry) : [];
  const classNames = (ids: string[]) => ids.map((id) => lookup.className.get(id)).join(" + ");
  const visibleLeftovers = leftovers.filter((l) => view === "all" || classesOf(l.allocation).includes(view));
  const leftoverHours = leftovers.reduce((n, l) => n + l.hours, 0);
  const issues = [...report.conflicts, ...report.warnings];

  const handleFill = async () => {
    setIsFilling(true);
    setHeld(null);
    try {
      const next = await fillRemaining(schoolId, data, entries);
      const added =
        leftoverHours - remainingHours(data.allocations, next).reduce((n, l) => n + l.hours, 0);
      if (added > 0) commit(next, `${added} JP terpasang.`);
      else {
        setNotice(
          "Tidak ada tempat kosong yang cocok. Kunci kartu yang sudah pas, lalu Generate ulang agar sisanya disusun kembali."
        );
      }
    } finally {
      setIsFilling(false);
    }
  };

  const renderCell = (classId: string, slot: TimeSlot, wide: boolean) => {
    if (slot.isBreak) {
      return (
        <div
          title={getBreakLabel(slot)}
          className="flex h-12 items-center justify-center overflow-hidden rounded-md bg-gray-200 px-1 text-center text-[11px] leading-tight text-gray-600"
        >
          {getBreakLabel(slot)}
        </div>
      );
    }
    const entry = byCell.get(`${slot.id}|${classId}`);
    const subject = lookup.subject.get(entry?.subjectId || "");
    const teacher = lookup.teacher.get(entry?.teacherId || "");
    const place = `${lookup.className.get(classId)}, ${DAY_LABELS[slot.day]} jam ${slot.slotNumber}`;
    return (
      <Cell
        classId={classId}
        slot={slot}
        entry={entry}
        title={(wide ? subject?.name : subject?.code) || "?"}
        subtitle={(wide ? teacher?.name : teacher?.code) || "?"}
        label={
          entry
            ? `${place}: ${subject?.name || "?"}, ${teacher?.name || "?"}${entry.locked ? ", terkunci" : ""}`
            : `${place}: kosong`
        }
        color={subject?.color || COLORS[9]}
        selected={!!entry && heldGroup.includes(entry)}
        dimmed={!held && !!focusTeacherId && entry?.teacherId !== focusTeacherId}
        target={held?.classIds.includes(classId) ? targets.get(slot.id) : undefined}
        wide={wide}
        onPress={press}
        onHold={hold}
        onDropAt={drop}
      />
    );
  };

  return (
    <div className="space-y-4 p-4 pb-44 md:p-6 md:pb-36">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-52">
          <Select
            label="Tampilkan"
            value={view}
            onChange={(e) => {
              setView(e.target.value);
              setHeld(null);
            }}
            options={[
              { value: "all", label: "Semua kelas, seminggu" },
              ...classes.map((c) => ({ value: c.id, label: `Kelas ${c.name}` })),
            ]}
          />
        </div>
        <div className="w-full sm:w-52">
          <Select
            label="Sorot Guru"
            value={focusTeacherId}
            onChange={(e) => {
              setFocusTeacherId(e.target.value);
              setHeld(null);
            }}
            options={[
              { value: "", label: "Tidak ada" },
              ...data.teachers.map((t) => ({ value: t.id, label: `${t.code} - ${t.name}` })),
            ]}
          />
        </div>
        <Button variant="secondary" onClick={undo} disabled={past.length === 0 || isFilling} aria-label="Urungkan">
          <Undo2 size={18} />
        </Button>
        <Button variant="secondary" onClick={redo} disabled={future.length === 0 || isFilling} aria-label="Ulangi">
          <Redo2 size={18} />
        </Button>
        <Button onClick={handleFill} isLoading={isFilling} disabled={leftoverHours === 0}>
          {!isFilling && <Sparkles size={16} />}
          Pasang Sisa ({leftoverHours} JP)
        </Button>
      </div>

      {quality && entries.length > 0 && <QualityPanel quality={quality} />}

      {issues.length === 0 ? (
        <p className="text-sm text-emerald-800">Tidak ada bentrok.</p>
      ) : (
        <details className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-800">
          <summary className="cursor-pointer font-medium">
            <span className={report.conflicts.length ? "text-red-700" : ""}>
              {report.conflicts.length} bentrok
            </span>
            , {report.warnings.length} peringatan
          </summary>
          <ul className="mt-2 max-h-48 list-disc space-y-1 overflow-y-auto pl-5">
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="overflow-auto rounded-lg bg-white p-2 shadow-sm">
        {view === "all" ? (
          <table className="border-separate border-spacing-0.5">
            <thead>
              <tr>
                <th rowSpan={2} className="sticky left-0 z-10 bg-white px-2 text-left text-sm text-gray-700">
                  Kelas
                </th>
                {days.map((day) => (
                  <th
                    key={day}
                    colSpan={slotsOf(day).length}
                    className="border-l-4 border-white bg-teal-700 px-2 py-1 text-left text-sm text-white"
                  >
                    {DAY_LABELS[day]}
                  </th>
                ))}
              </tr>
              <tr>
                {days.flatMap((day) =>
                  slotsOf(day).map((slot, i) => (
                    <th
                      key={slot.id}
                      title={`${slot.startTime}-${slot.endTime}`}
                      className={`text-xs font-medium text-gray-600 ${i === 0 ? "border-l-4 border-white" : ""}`}
                    >
                      {slot.slotNumber}
                    </th>
                  ))
                )}
              </tr>
            </thead>
            <tbody>
              {classes.map((cls) => (
                <tr key={cls.id}>
                  <th className="sticky left-0 z-10 whitespace-nowrap bg-white px-2 text-left text-sm font-bold text-gray-900">
                    {cls.name}
                  </th>
                  {days.flatMap((day) =>
                    slotsOf(day).map((slot, i) => (
                      <td key={slot.id} className={`p-0 ${i === 0 ? "border-l-4 border-white" : ""}`}>
                        {renderCell(cls.id, slot, false)}
                      </td>
                    ))
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full border-separate border-spacing-1">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-white px-1 text-left text-sm text-gray-700">Jam</th>
                {days.map((day) => (
                  <th key={day} className="rounded-md bg-teal-700 px-2 py-1 text-sm text-white">
                    {DAY_LABELS[day]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {getVisibleSlotNumbers(data.timeSlots).map((n) => (
                <tr key={n}>
                  <th className="sticky left-0 z-10 bg-white px-1 text-left text-sm text-gray-700">{n}</th>
                  {days.map((day) => {
                    const slot = data.timeSlots.find((s) => s.day === day && s.slotNumber === n);
                    return (
                      <td key={day} className="p-0">
                        {slot && renderCell(view, slot, true)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <section aria-label="Sisa jam" className="rounded-lg bg-white p-4 shadow-sm">
        <h2 className="text-base font-bold text-gray-900">Sisa jam belum terpasang</h2>
        {visibleLeftovers.length === 0 ? (
          <p className="mt-1 text-sm text-gray-600">Semua jam sudah terpasang.</p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {visibleLeftovers.map(({ allocation, hours }) => {
              const subject = lookup.subject.get(allocation.subjectId);
              const teacher = lookup.teacher.get(allocation.teacherId);
              const card: Held = {
                classId: allocation.classId,
                teacherId: allocation.teacherId,
                subjectId: allocation.subjectId,
                classIds: classesOf(allocation),
              };
              const active =
                !!held &&
                !held.entryId &&
                held.classId === card.classId &&
                held.teacherId === card.teacherId &&
                held.subjectId === card.subjectId;
              return (
                <button
                  key={allocation.id}
                  type="button"
                  draggable
                  aria-pressed={active}
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/plain", allocation.id);
                    setHeld(card);
                  }}
                  onClick={() => {
                    setNotice("");
                    setHeld(active ? null : card);
                  }}
                  className={`min-h-11 rounded-md px-3 py-1.5 text-left text-xs ${subject?.color || COLORS[9]} ${
                    active ? "outline outline-[3px] -outline-offset-2 outline-blue-700" : ""
                  }`}
                >
                  <span className="block font-bold">
                    {classNames(card.classIds)} {subject?.name || "?"}
                  </span>
                  {teacher?.name || "?"}, sisa {hours} JP
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Panel bawah: selalu terlihat di layar kecil saat memindahkan kartu */}
      <div className="fixed inset-x-4 bottom-12 z-20 rounded-lg border border-gray-300 bg-white px-4 py-3 shadow-lg lg:left-[17.5rem] lg:right-6">
        <p role="status" className={`text-sm font-medium text-gray-900 ${notice ? "" : "sr-only"}`}>
          {notice}
        </p>
        {held ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 basis-52 text-sm text-gray-700">
              <strong className="text-gray-900">
                {classNames(held.classIds)} {lookup.subject.get(held.subjectId)?.name}
              </strong>
              , {lookup.teacher.get(held.teacherId)?.name}.{" "}
              {heldEntry?.locked ? "Terkunci." : "Pilih tujuan: hijau aman, kuning melewati batas."}
            </p>
            {heldEntry && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  commit(
                    entries.map((e) =>
                      heldGroup.includes(e) ? { ...e, locked: !heldEntry.locked } : e
                    )
                  )
                }
              >
                {heldEntry.locked ? <LockOpen size={16} /> : <Lock size={16} />}
                {heldEntry.locked ? "Buka Kunci" : "Kunci"}
              </Button>
            )}
            {heldEntry && !heldEntry.locked && (
              <Button size="sm" variant="secondary" onClick={() => commit(entries.filter((e) => !heldGroup.includes(e)))}>
                <PackageOpen size={16} />
                Lepas
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => setHeld(null)} aria-label="Batal pilih">
              <X size={16} />
            </Button>
          </div>
        ) : (
          !notice && (
            <p className="text-sm text-gray-700">
              Ketuk kartu lalu ketuk jam tujuan. Di komputer, kartu juga bisa diseret.
            </p>
          )
        )}
      </div>
    </div>
  );
}

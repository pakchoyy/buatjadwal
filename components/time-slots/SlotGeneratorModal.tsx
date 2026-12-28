"use client";

import { useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import { DAYS, DAY_LABELS, Day, SchoolLevel, SCHOOL_LEVEL_LABELS, TimeSlotFormData } from "@/lib/types";
import { addMinutes } from "@/lib/utils";

/** Lama 1 JP per jenjang; "other" memakai durasi SMP. */
const LESSON_MINUTES: Record<SchoolLevel, number> = {
  sd: 35, mi: 35, sdit: 35, smp: 40, mts: 40, sma: 45, ma: 45, smk: 45, other: 40,
};

type NewSlot = Omit<TimeSlotFormData, "schoolId">;

interface SlotGeneratorModalProps {
  level: SchoolLevel;
  hasSlots: boolean;
  onClose: () => void;
  onSubmit: (slots: NewSlot[]) => void;
}

/** Buat slot seminggu sekaligus dari jam mulai, lama JP, dan istirahat. */
export default function SlotGeneratorModal({ level, hasSlots, onClose, onSubmit }: SlotGeneratorModalProps) {
  const [start, setStart] = useState("07:00");
  const [minutes, setMinutes] = useState(String(LESSON_MINUTES[level]));
  const [opening, setOpening] = useState("");
  const [openingMinutes, setOpeningMinutes] = useState("15");
  const [hours, setHours] = useState<Record<Day, string>>({
    monday: "8", tuesday: "8", wednesday: "8", thursday: "8", friday: "6", saturday: "0",
  });
  const [breaks, setBreaks] = useState([
    { after: "4", minutes: "15" },
    { after: "7", minutes: "30" },
  ]);
  const [error, setError] = useState("");

  const plan = useMemo((): { slots: NewSlot[]; error?: string } => {
    try {
      const slots: NewSlot[] = [];
      for (const day of DAYS) {
        const count = Number(hours[day]) || 0;
        if (count < 1) continue;
        let time = start;
        let slotNumber = 1;
        const add = (length: number, extra: Pick<NewSlot, "isBreak" | "activityLabel">) => {
          if (!(length >= 1)) throw new Error("Semua durasi minimal 1 menit");
          const endTime = addMinutes(time, length);
          slots.push({ day, slotNumber: slotNumber++, startTime: time, endTime, ...extra });
          time = endTime;
        };
        if (opening.trim()) {
          add(Number(openingMinutes), { isBreak: true, activityLabel: opening.trim() });
        }
        for (let n = 1; n <= count; n++) {
          add(Number(minutes), { isBreak: false });
          const rest = breaks.find((b) => Number(b.after) === n);
          if (rest && n < count) add(Number(rest.minutes), { isBreak: true });
        }
      }
      if (slots.length === 0) throw new Error("Isi jumlah JP minimal di satu hari");
      return { slots };
    } catch (err) {
      return { slots: [], error: err instanceof Error ? err.message : "Isian tidak valid" };
    }
  }, [breaks, hours, minutes, opening, openingMinutes, start]);

  const days = DAYS.filter((day) => plan.slots.some((s) => s.day === day));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (plan.error) return setError(plan.error);
    try {
      onSubmit(plan.slots);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan");
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Buat Slot Otomatis" size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Alert type="error" message={error} onClose={() => setError("")} />}
        <div className="grid grid-cols-2 gap-4">
          <Input label="Jam Mulai" type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
          <Input
            label="Lama 1 JP (menit)"
            type="number"
            min="1"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            helperText={`${SCHOOL_LEVEL_LABELS[level]}: ${LESSON_MINUTES[level]} menit`}
            required
          />
        </div>

        <fieldset>
          <legend className="mb-1 text-sm font-medium text-gray-700">
            JP per hari (0 = tidak dibuat)
          </legend>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            {DAYS.map((day) => (
              <Input
                key={day}
                label={DAY_LABELS[day]}
                type="number"
                min="0"
                max="16"
                value={hours[day]}
                onChange={(e) => setHours({ ...hours, [day]: e.target.value })}
              />
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Kegiatan Pagi"
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
            placeholder="Contoh: 7KAIH (opsional)"
          />
          <Input
            label="Durasi (menit)"
            type="number"
            min="1"
            value={openingMinutes}
            onChange={(e) => setOpeningMinutes(e.target.value)}
            disabled={!opening.trim()}
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-700">Istirahat</legend>
          {breaks.map((b, i) => (
            <div key={i} className="flex items-end gap-3">
              <Input
                label="Setelah JP ke-"
                type="number"
                min="1"
                value={b.after}
                onChange={(e) =>
                  setBreaks(breaks.map((x, k) => (k === i ? { ...x, after: e.target.value } : x)))
                }
              />
              <Input
                label="Menit"
                type="number"
                min="1"
                value={b.minutes}
                onChange={(e) =>
                  setBreaks(breaks.map((x, k) => (k === i ? { ...x, minutes: e.target.value } : x)))
                }
              />
              <button
                type="button"
                aria-label={`Hapus istirahat ${i + 1}`}
                onClick={() => setBreaks(breaks.filter((_, k) => k !== i))}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-red-700 hover:bg-red-50"
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setBreaks([...breaks, { after: "", minutes: "15" }])}
          >
            Tambah Istirahat
          </Button>
        </fieldset>

        <div className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
          {plan.error ||
            days.map((day) => {
              const slots = plan.slots.filter((s) => s.day === day);
              return (
                <p key={day}>
                  {DAY_LABELS[day]}: {slots.filter((s) => !s.isBreak).length} JP, pulang{" "}
                  {slots[slots.length - 1].endTime}
                </p>
              );
            })}
        </div>
        {hasSlots && (
          <p className="text-sm text-amber-800">
            Slot lama di hari yang diisi akan diganti. Jadwal tetap menempel di jam ke-n yang sama;
            kartu di jam yang hilang kembali ke sisa jam.
          </p>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit">Buat Slot</Button>
        </div>
      </form>
    </Modal>
  );
}

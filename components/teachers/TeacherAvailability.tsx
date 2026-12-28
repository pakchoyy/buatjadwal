"use client";

import { DAYS, DAY_LABELS, TimeSlot } from "@/lib/types";

interface TeacherAvailabilityProps {
  timeSlots: TimeSlot[]; // hanya jam pelajaran
  offSlotIds: string[];
  avoidSlotIds: string[];
  onChange: (value: { offSlotIds: string[]; avoidSlotIds: string[] }) => void;
}

type Status = "free" | "avoid" | "off";

const NEXT: Record<Status, Status> = { free: "avoid", avoid: "off", off: "free" };
const LABEL: Record<Status, string> = { free: "Bisa", avoid: "Hindari", off: "Off" };
const STYLE: Record<Status, string> = {
  free: "border-gray-200 bg-white text-gray-500 hover:border-teal-400",
  avoid: "border-amber-300 bg-amber-100 text-amber-900",
  off: "border-red-300 bg-red-100 text-red-800",
};

/** Kisi jam mengajar: ketuk jam (atau nama hari) untuk mengganti statusnya. */
export default function TeacherAvailability({
  timeSlots,
  offSlotIds,
  avoidSlotIds,
  onChange,
}: TeacherAvailabilityProps) {
  const days = DAYS.filter((day) => timeSlots.some((s) => s.day === day));
  const slotNumbers = Array.from(new Set(timeSlots.map((s) => s.slotNumber))).sort((a, b) => a - b);

  const statusOf = (id: string): Status =>
    offSlotIds.includes(id) ? "off" : avoidSlotIds.includes(id) ? "avoid" : "free";

  const advance = (ids: string[]) => {
    // Satu hari sekaligus: bila campur, mulai lagi dari awal.
    const first = statusOf(ids[0]);
    const next = NEXT[ids.every((id) => statusOf(id) === first) ? first : "free"];
    const off = offSlotIds.filter((id) => !ids.includes(id));
    const avoid = avoidSlotIds.filter((id) => !ids.includes(id));
    onChange({
      offSlotIds: next === "off" ? [...off, ...ids] : off,
      avoidSlotIds: next === "avoid" ? [...avoid, ...ids] : avoid,
    });
  };

  if (days.length === 0) {
    return (
      <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
        Isi Slot Waktu dulu untuk mengatur jam mengajar guru.
      </p>
    );
  }

  return (
    <div>
      <p className="text-sm font-medium text-gray-700">Jam Mengajar</p>
      <p className="mb-2 text-sm text-gray-500">
        Ketuk jam untuk mengganti: Bisa, Hindari, Off. Ketuk nama hari untuk seharian.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-1 text-xs">
          <thead>
            <tr>
              <th className="w-10 font-medium text-gray-500">Jam</th>
              {days.map((day) => (
                <th key={day}>
                  <button
                    type="button"
                    onClick={() => advance(timeSlots.filter((s) => s.day === day).map((s) => s.id))}
                    className="h-9 w-full rounded-md px-1 font-semibold text-gray-700 hover:bg-gray-100"
                  >
                    {DAY_LABELS[day]}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slotNumbers.map((n) => (
              <tr key={n}>
                <td className="text-center text-gray-500">{n}</td>
                {days.map((day) => {
                  const slot = timeSlots.find((s) => s.day === day && s.slotNumber === n);
                  if (!slot) return <td key={day} />;
                  const status = statusOf(slot.id);
                  return (
                    <td key={day}>
                      <button
                        type="button"
                        aria-label={`${DAY_LABELS[day]} jam ${n}: ${LABEL[status]}`}
                        onClick={() => advance([slot.id])}
                        className={`h-9 w-full rounded-md border font-medium ${STYLE[status]}`}
                      >
                        {LABEL[status]}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

"use client";

import { DAYS, DAY_LABELS, TimeSlot } from "@/lib/types";

interface TeacherAvailabilityProps {
  timeSlots: TimeSlot[]; // hanya jam pelajaran
  offSlotIds: string[];
  onChange: (offSlotIds: string[]) => void;
}

/** Kisi jam mengajar: ketuk jam (atau nama hari) untuk menandai guru tidak bisa. */
export default function TeacherAvailability({ timeSlots, offSlotIds, onChange }: TeacherAvailabilityProps) {
  const days = DAYS.filter((day) => timeSlots.some((s) => s.day === day));
  const slotNumbers = Array.from(new Set(timeSlots.map((s) => s.slotNumber))).sort((a, b) => a - b);
  const off = new Set(offSlotIds);

  const toggle = (ids: string[]) => {
    const allOff = ids.every((id) => off.has(id));
    onChange(
      allOff
        ? offSlotIds.filter((id) => !ids.includes(id))
        : Array.from(new Set([...offSlotIds, ...ids]))
    );
  };

  if (days.length === 0) {
    return (
      <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
        Isi Slot Waktu dulu untuk mengatur jam off guru.
      </p>
    );
  }

  return (
    <div>
      <p className="text-sm font-medium text-gray-700">Jam Off</p>
      <p className="mb-2 text-sm text-gray-500">
        Ketuk jam saat guru tidak bisa mengajar. Ketuk nama hari untuk seharian.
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
                    onClick={() => toggle(timeSlots.filter((s) => s.day === day).map((s) => s.id))}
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
                  const isOff = off.has(slot.id);
                  return (
                    <td key={day}>
                      <button
                        type="button"
                        aria-pressed={isOff}
                        aria-label={`${DAY_LABELS[day]} jam ${n}: ${isOff ? "off" : "bisa"}`}
                        onClick={() => toggle([slot.id])}
                        className={`h-9 w-full rounded-md border font-medium ${
                          isOff
                            ? "border-red-300 bg-red-100 text-red-800"
                            : "border-gray-200 bg-white text-gray-400 hover:border-teal-400"
                        }`}
                      >
                        {isOff ? "Off" : "Bisa"}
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

"use client";

import { useState } from "react";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import { Day, DAY_LABELS } from "@/lib/types";

interface MorningActivityModalProps {
  days: Day[];
  onClose: () => void;
  /** Boleh melempar Error; pesannya ditampilkan di modal. */
  onSubmit: (days: Day[], label: string, minutes: number) => void;
}

/** Sisipkan upacara/pembiasaan sebelum jam pertama. */
export default function MorningActivityModal({ days, onClose, onSubmit }: MorningActivityModalProps) {
  const [selected, setSelected] = useState<Day[]>(days);
  const [label, setLabel] = useState("Pembiasaan 7KAIH");
  const [minutes, setMinutes] = useState("15");
  const [error, setError] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      onSubmit(selected, label.trim(), Number(minutes));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan");
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Pembiasaan Pagi">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-gray-600">
          Kegiatan disisipkan sebelum jam pertama. Semua jam di hari itu otomatis mundur.
        </p>
        {error && <Alert type="error" message={error} onClose={() => setError("")} />}
        <Input
          label="Nama Kegiatan"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          required
        />
        <Input
          label="Durasi (menit)"
          type="number"
          min="1"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          required
        />
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-gray-700">Hari</legend>
          <div className="flex flex-wrap gap-2">
            {days.map((day) => (
              <label
                key={day}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-gray-300 px-3 text-sm text-gray-700"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(day)}
                  onChange={() =>
                    setSelected((prev) =>
                      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
                    )
                  }
                  className="h-4 w-4 accent-teal-600"
                />
                {DAY_LABELS[day]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit">Sisipkan</Button>
        </div>
      </form>
    </Modal>
  );
}

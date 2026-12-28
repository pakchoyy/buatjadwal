"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { LocalDB } from "@/lib/db";
import { diagnose } from "@/lib/schedule-engine";
import { loadEngineData } from "@/lib/scheduler";

interface Step {
  label: string;
  href: string;
  done: boolean;
  status: string;
}

/** Pemandu langkah demi langkah: apa yang sudah siap dan apa yang perlu dibereskan. */
export default function StepAssistant() {
  const [steps, setSteps] = useState<Step[]>([]);
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    const school = LocalDB.getSchool();
    const data = school && loadEngineData(school.id);
    const count = (n = 0, unit: string) => (n ? `${n} ${unit}` : "Belum diisi");
    const lessons = data?.timeSlots.filter((s) => !s.isBreak).length;
    const idle = data
      ? data.classes.filter(
          (c) => !data.allocations.some((a) => a.classId === c.id || a.jointClassIds?.includes(c.id))
        )
      : [];
    const allocated = !!data?.allocations.length && idle.length === 0;
    const list: Step[] = [
      { label: "Data sekolah", href: "/schools", done: !!school, status: school?.name || "Belum diisi" },
      { label: "Kelas", href: "/classes", done: !!data?.classes.length, status: count(data?.classes.length, "kelas") },
      { label: "Guru", href: "/teachers", done: !!data?.teachers.length, status: count(data?.teachers.length, "guru") },
      { label: "Mata pelajaran", href: "/subjects", done: !!data?.subjects.length, status: count(data?.subjects.length, "mapel") },
      { label: "Slot waktu", href: "/time-slots", done: !!lessons, status: count(lessons, "JP per minggu") },
      {
        label: "Alokasi mengajar",
        href: "/teaching-allocations",
        done: allocated,
        status:
          data?.allocations.length && idle.length
            ? `Belum ada untuk kelas ${idle.map((c) => c.name).join(", ")}`
            : count(data?.allocations.length, "alokasi"),
      },
    ];
    setSteps(list);
    setProblems(data && list.slice(0, 5).every((s) => s.done) && data.allocations.length ? diagnose(data) : []);
  }, []);

  if (steps.length === 0) return null;
  const next = steps.find((s) => !s.done);

  return (
    <section aria-label="Persiapan" className="mb-6 rounded-lg bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold text-gray-900">
        {next
          ? `Langkah berikutnya: ${next.label.toLowerCase()}`
          : problems.length
            ? "Bereskan ini dulu supaya jadwal bisa penuh"
            : "Data siap, jadwal bisa dibuat"}
      </h2>
      {problems.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-800">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <ol className="mt-3 grid gap-2 sm:grid-cols-2">
        {steps.map((step, i) => (
          <li key={step.href}>
            <Link
              href={step.href}
              className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 text-sm ${
                step === next ? "border-teal-600 bg-teal-50" : "border-gray-200 hover:border-teal-400"
              }`}
            >
              <span
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                  step.done ? "bg-teal-700 text-white" : "bg-gray-200 text-gray-700"
                }`}
              >
                {step.done ? <Check size={14} aria-label="Selesai" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block font-semibold text-gray-900">{step.label}</span>
                <span className="block text-gray-600">{step.status}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

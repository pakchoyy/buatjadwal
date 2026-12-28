/**
 * Rules Page - relasi antar kartu (mapel) yang dipatuhi generator
 */

"use client";

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import Select from "@/components/ui/Select";
import { LocalDB } from "@/lib/db";
import { AlertState, CardRelation, Class, RelationType, Subject } from "@/lib/types";

const TYPES: Record<RelationType, { label: string; help: string }> = {
  notSameDay: {
    label: "Dua mapel tidak di hari yang sama",
    help: "Contoh: PJOK dan Seni Budaya tidak sehari.",
  },
  notAdjacent: {
    label: "Dua mapel tidak bersambung",
    help: "Contoh: Matematika tidak langsung sebelum atau sesudah IPA.",
  },
  notAtEdge: {
    label: "Mapel tidak di jam pertama/terakhir",
    help: "Contoh: PJOK tidak di jam terakhir.",
  },
  sameTime: {
    label: "Mapel berjalan bersamaan di beberapa kelas",
    help: "Contoh: PAI kelas 7A dan 7B di jam yang sama, dengan guru berbeda. Kalau gurunya sama, pakai kelas gabungan di Alokasi Mengajar.",
  },
};

const EDGES = { first: "jam pertama", last: "jam terakhir", both: "jam pertama dan terakhir" };

export default function RulesPage() {
  const [schoolId, setSchoolId] = useState("");
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [relations, setRelations] = useState<CardRelation[]>([]);
  const [type, setType] = useState<RelationType>("notSameDay");
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [edge, setEdge] = useState<"first" | "last" | "both">("last");
  const [classIds, setClassIds] = useState<string[]>([]);
  const [alert, setAlert] = useState<AlertState>({ show: false, type: "info", message: "" });

  const load = () => {
    const school = LocalDB.getSchool();
    if (!school) return;
    setSchoolId(school.id);
    setSubjects(LocalDB.listSubjects(school.id));
    setClasses(
      LocalDB.listClasses(school.id).sort((a, b) => a.name.localeCompare(b.name, "id", { numeric: true }))
    );
    setRelations(LocalDB.listRelations(school.id));
  };
  useEffect(load, []);

  const pair = type === "notSameDay" || type === "notAdjacent";
  const subjectName = (id: string) => subjects.find((s) => s.id === id)?.name || "?";

  const describe = (r: CardRelation) => {
    const [a, b] = r.subjectIds.map(subjectName);
    if (r.type === "notSameDay") return `${a} dan ${b} tidak di hari yang sama`;
    if (r.type === "notAdjacent") return `${a} dan ${b} tidak bersambung`;
    if (r.type === "notAtEdge") return `${a} tidak di ${EDGES[r.edge || "both"]}`;
    return `${a} berjalan bersamaan`;
  };
  const describeClasses = (r: CardRelation) =>
    r.classIds.length === 0
      ? "Semua kelas"
      : `Kelas ${classes.filter((c) => r.classIds.includes(c.id)).map((c) => c.name).join(", ")}`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      LocalDB.createRelation({
        schoolId,
        type,
        subjectIds: pair ? [first, second] : [first],
        classIds,
        edge: type === "notAtEdge" ? edge : undefined,
      });
      setFirst("");
      setSecond("");
      setClassIds([]);
      load();
      setAlert({
        show: true,
        type: "success",
        message: "Aturan ditambahkan. Generate ulang agar jadwal mengikutinya.",
      });
    } catch (err) {
      setAlert({
        show: true,
        type: "error",
        message: err instanceof Error ? err.message : "Terjadi kesalahan",
      });
    }
  };

  if (subjects.length === 0) {
    return <p className="p-12 text-center text-gray-600">Isi Mata Pelajaran dulu untuk membuat aturan.</p>;
  }

  const options = subjects.map((s) => ({ value: s.id, label: s.name }));
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-6">
      {alert.show && (
        <Alert type={alert.type} message={alert.message} onClose={() => setAlert({ ...alert, show: false })} />
      )}

      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold text-gray-900">Tambah aturan</h2>
        <Select
          label="Jenis Aturan"
          value={type}
          onChange={(e) => setType(e.target.value as RelationType)}
          options={Object.entries(TYPES).map(([value, { label }]) => ({ value, label }))}
          helperText={TYPES[type].help}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={pair ? "Mapel Pertama" : "Mapel"}
            value={first}
            onChange={(e) => setFirst(e.target.value)}
            options={options}
            placeholder="Pilih mapel"
            required
          />
          {pair && (
            <Select
              label="Mapel Kedua"
              value={second}
              onChange={(e) => setSecond(e.target.value)}
              options={options.filter((o) => o.value !== first)}
              placeholder="Pilih mapel"
              required
            />
          )}
          {type === "notAtEdge" && (
            <Select
              label="Yang Dilarang"
              value={edge}
              onChange={(e) => setEdge(e.target.value as typeof edge)}
              options={Object.entries(EDGES).map(([value, label]) => ({
                value,
                label: label[0].toUpperCase() + label.slice(1),
              }))}
            />
          )}
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-gray-700">
            {type === "sameTime"
              ? "Kelas yang jamnya bersamaan (minimal dua)"
              : "Berlaku untuk kelas (kosongkan untuk semua kelas)"}
          </legend>
          <div className="flex flex-wrap gap-2">
            {classes.map((c) => (
              <label
                key={c.id}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-gray-300 px-3 text-sm text-gray-700"
              >
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-teal-600"
                  checked={classIds.includes(c.id)}
                  onChange={() =>
                    setClassIds((prev) =>
                      prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                    )
                  }
                />
                {c.name}
              </label>
            ))}
          </div>
        </fieldset>
        <Button type="submit">Tambah Aturan</Button>
      </form>

      <section className="rounded-lg bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold text-gray-900">Aturan aktif</h2>
        {relations.length === 0 ? (
          <p className="mt-2 text-sm text-gray-600">
            Belum ada aturan. Jadwal tetap bisa dibuat tanpa aturan tambahan.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-gray-200">
            {relations.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2">
                <div className="flex-1 text-sm">
                  <p className="font-medium text-gray-900">{describe(r)}</p>
                  <p className="text-gray-600">{describeClasses(r)}</p>
                </div>
                <button
                  type="button"
                  aria-label={`Hapus aturan: ${describe(r)}`}
                  onClick={() => {
                    LocalDB.deleteRelation(r.id);
                    load();
                  }}
                  className="grid h-11 w-11 place-items-center rounded-lg text-red-700 hover:bg-red-50"
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

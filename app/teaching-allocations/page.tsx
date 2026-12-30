/**
 * Teaching Allocations Page - CRUD untuk alokasi mengajar
 */

"use client";

import { useState, useEffect, useRef } from "react";
import { ClipboardList, Download, Pencil, Plus, Trash2, Upload } from "lucide-react";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Alert from "@/components/ui/Alert";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { LocalDB } from "@/lib/db";
import { 
  TeachingAllocation, 
  Teacher, 
  Subject, 
  Class,
  AlertState, 
  TeachingAllocationFormData 
} from "@/lib/types";
import { sessionPatterns } from "@/lib/utils";
import { downloadTemplate, parseExcelFile } from "@/lib/spreadsheet-import";
import { Analytics } from "@/lib/analytics";

/** Pilihan pola yang wajar: paling banyak 6 pertemuan, ditambah pola yang sedang dipakai. */
function patternOptions({ hoursPerWeek, sessionPattern }: TeachingAllocationFormData): string[] {
  const patterns = sessionPatterns(hoursPerWeek)
    .filter((p) => p.length <= 6)
    .map((p) => p.join("+"));
  const current = sessionPattern?.join("+");
  return current && !patterns.includes(current) ? [current, ...patterns] : patterns;
}

export default function TeachingAllocationsPage() {
  const [allocations, setAllocations] = useState<TeachingAllocation[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAllocation, setEditingAllocation] = useState<TeachingAllocation | null>(null);
  const [formData, setFormData] = useState<TeachingAllocationFormData>({
    schoolId: "",
    teacherId: "",
    subjectId: "",
    classId: "",
    hoursPerWeek: 1,
  });
  const [alert, setAlert] = useState<AlertState>({
    show: false,
    type: "info",
    message: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{
    isOpen: boolean;
    allocationId: string | null;
  }>({ isOpen: false, allocationId: null });
  const [importResult, setImportResult] = useState<{
    isOpen: boolean;
    imported: number;
    errors: { row: number; message: string }[];
  }>({ isOpen: false, imported: 0, errors: [] });
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = () => {
    const school = LocalDB.getSchool();
    if (school) {
      setAllocations(LocalDB.listTeachingAllocations(school.id));
      setTeachers(LocalDB.listTeachers(school.id));
      setSubjects(LocalDB.listSubjects(school.id));
      setClasses(LocalDB.listClasses(school.id));
    }
  };

  const getTeacherName = (teacherId: string) => {
    const teacher = teachers.find((t) => t.id === teacherId);
    return teacher ? `${teacher.code} - ${teacher.name}` : "Unknown";
  };

  const getSubjectName = (subjectId: string) => {
    const subject = subjects.find((s) => s.id === subjectId);
    return subject ? `${subject.code} - ${subject.name}` : "Unknown";
  };

  const getClassName = (classId: string) => {
    const cls = classes.find((c) => c.id === classId);
    return cls ? cls.name : "Unknown";
  };

  const handleDownloadTemplate = () => {
    downloadTemplate(
      "Template_Import_Alokasi_Mengajar.xlsx",
      ["Kode Guru", "Kode Mapel", "Nama Kelas", "Jam/Minggu", "Pola Sesi", "Gabung Dengan"],
      [
        ["GURU01", "MTK", "1A", "4", "2+2", ""],
        ["GURU01", "BIN", "1A", "3", "", "1B, 1C"],
        ["GURU02", "MTK", "1B", "4", "", ""],
      ]
    );
  };

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);

    try {
      const { rows } = await parseExcelFile(file);
      const school = LocalDB.getSchool();
      if (!school) throw new Error("Silakan buat data sekolah terlebih dahulu");

      // Refresh lookup data
      const teachersList = LocalDB.listTeachers(school.id);
      const subjectsList = LocalDB.listSubjects(school.id);
      const classesList = LocalDB.listClasses(school.id);

      const errors: { row: number; message: string }[] = [];
      let imported = 0;

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const kodeGuru = (row["kode guru"] || "").trim();
        const kodeMapel = (row["kode mapel"] || "").trim();
        const namaKelas = (row["nama kelas"] || "").trim();
        const jamStr = row["jam/minggu"] || "";

        if (!kodeGuru) {
          errors.push({ row: i + 2, message: "Kode Guru kosong" });
          continue;
        }

        const teacher = teachersList.find((t) => t.code === kodeGuru);
        if (!teacher) {
          errors.push({ row: i + 2, message: `Guru dengan kode "${kodeGuru}" tidak ditemukan` });
          continue;
        }

        const subject = subjectsList.find((s) => s.code === kodeMapel);
        if (!subject) {
          errors.push({ row: i + 2, message: `Mapel dengan kode "${kodeMapel}" tidak ditemukan` });
          continue;
        }

        const cls = classesList.find((c) => c.name === namaKelas);
        if (!cls) {
          errors.push({ row: i + 2, message: `Kelas "${namaKelas}" tidak ditemukan` });
          continue;
        }

        const hoursPerWeek = parseInt(jamStr);
        if (isNaN(hoursPerWeek) || hoursPerWeek < 1) {
          errors.push({ row: i + 2, message: "Jam/Minggu harus berupa angka minimal 1" });
          continue;
        }

        const pola = (row["pola sesi"] || "").replace(/\s/g, "");
        if (pola && !/^\d+(\+\d+)*$/.test(pola)) {
          errors.push({ row: i + 2, message: `Pola sesi "${pola}" tidak valid, contoh: 2+2` });
          continue;
        }
        const jointNames = (row["gabung dengan"] || "").split(",").map((n) => n.trim()).filter(Boolean);
        const unknown = jointNames.find((n) => !classesList.some((c) => c.name === n));
        if (unknown) {
          errors.push({ row: i + 2, message: `Kelas gabungan "${unknown}" tidak ditemukan` });
          continue;
        }

        try {
          LocalDB.createTeachingAllocation({
            schoolId: school.id,
            teacherId: teacher.id,
            subjectId: subject.id,
            classId: cls.id,
            hoursPerWeek,
            sessionPattern: pola ? pola.split("+").map(Number) : undefined,
            jointClassIds: classesList
              .filter((c) => c.id !== cls.id && jointNames.includes(c.name))
              .map((c) => c.id),
          });
          imported++;
        } catch (err) {
          errors.push({ row: i + 2, message: err instanceof Error ? err.message : "Error" });
        }
      }

      setImportResult({ isOpen: true, imported, errors });
      loadData();
    } catch (err) {
      setAlert({
        show: true,
        type: "error",
        message: err instanceof Error ? err.message : "Gagal import",
      });
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleCreate = () => {
    const school = LocalDB.getSchool();
    if (!school) {
      setAlert({
        show: true,
        type: "error",
        message: "Silakan buat data sekolah terlebih dahulu",
      });
      return;
    }

    setEditingAllocation(null);
    setFormData({
      schoolId: school.id,
      teacherId: "",
      subjectId: "",
      classId: "",
      hoursPerWeek: 1,
    });
    setIsModalOpen(true);
  };

  const handleEdit = (allocation: TeachingAllocation) => {
    setEditingAllocation(allocation);
    setFormData({
      schoolId: allocation.schoolId,
      teacherId: allocation.teacherId,
      subjectId: allocation.subjectId,
      classId: allocation.classId,
      hoursPerWeek: allocation.hoursPerWeek,
      jointClassIds: allocation.jointClassIds,
      sessionPattern: allocation.sessionPattern,
    });
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      if (editingAllocation) {
        LocalDB.updateTeachingAllocation(editingAllocation.id, formData);
        setAlert({
          show: true,
          type: "success",
          message: "Alokasi mengajar berhasil diperbarui",
        });
      } else {
        LocalDB.createTeachingAllocation(formData);
        Analytics.teachingAssignmentCreated({
          page_name: "Teaching Allocations",
          feature: "master_data",
        });
        setAlert({
          show: true,
          type: "success",
          message: "Alokasi mengajar berhasil ditambahkan",
        });
      }

      setIsModalOpen(false);
      loadData();
    } catch (error) {
      setAlert({
        show: true,
        type: "error",
        message: error instanceof Error ? error.message : "Terjadi kesalahan",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteDialog.allocationId) return;

    try {
      LocalDB.deleteTeachingAllocation(deleteDialog.allocationId);
      Analytics.teachingAssignmentDeleted({
        page_name: "Teaching Allocations",
        feature: "master_data",
      });
      setAlert({
        show: true,
        type: "success",
        message: "Alokasi mengajar berhasil dihapus",
      });
      setDeleteDialog({ isOpen: false, allocationId: null });
      loadData();
    } catch (error) {
      setAlert({
        show: true,
        type: "error",
        message: error instanceof Error ? error.message : "Terjadi kesalahan",
      });
    }
  };

  return (
    <>
      {/* Action buttons */}
      <div className="p-4 md:p-6 pb-0">
        <div className="flex flex-wrap justify-center gap-3">
          <Button onClick={handleCreate}>
            <Plus size={16} />
            Tambah Alokasi
          </Button>
          <Button variant="secondary" onClick={handleDownloadTemplate}>
            <Download size={16} />
            <span className="hidden sm:inline">Download Template</span>
          </Button>
          <Button variant="secondary" onClick={handleImportClick} isLoading={isImporting}>
            <Upload size={16} />
            <span className="hidden sm:inline">Import Excel</span>
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={handleFileChange}
          />
        </div>
      </div>

      <div className="p-4 md:p-6">
        {alert.show && (
          <div className="mb-6">
            <Alert
              type={alert.type}
              message={alert.message}
              onClose={() => setAlert({ ...alert, show: false })}
            />
          </div>
        )}

        {/* Table */}
        <div className="bg-white rounded-lg shadow-sm overflow-hidden">
          {allocations.length === 0 ? (
            <div className="p-12 text-center">
              <div className="flex flex-col items-center gap-3">
                <ClipboardList size={48} className="text-gray-300" />
                <p className="text-gray-500">Belum ada data alokasi mengajar</p>
                <p className="text-sm text-gray-400">
                  Klik tombol &quot;Tambah Alokasi&quot; di atas untuk memulai
                </p>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Guru
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Mata Pelajaran
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Kelas
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Jam/Minggu
                    </th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {allocations.map((allocation, index) => (
                    <tr
                      key={allocation.id}
                      className={index % 2 === 0 ? "bg-white" : "bg-gray-50"}
                    >
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {getTeacherName(allocation.teacherId)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {getSubjectName(allocation.subjectId)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {[allocation.classId, ...(allocation.jointClassIds || [])]
                          .map(getClassName)
                          .join(" + ")}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {allocation.hoursPerWeek} jam
                        {allocation.sessionPattern && ` (${allocation.sessionPattern.join("+")})`}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleEdit(allocation)}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors"
                            title="Edit alokasi"
                          >
                            <Pencil size={14} />
                            Edit
                          </button>
                          <button
                            onClick={() =>
                              setDeleteDialog({ isOpen: true, allocationId: allocation.id })
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 transition-colors"
                            title="Hapus alokasi"
                          >
                            <Trash2 size={14} />
                            Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="mt-4 text-sm text-gray-500">
          Total: {allocations.length} alokasi mengajar
        </div>
      </div>

      {/* Form Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingAllocation ? "Edit Alokasi Mengajar" : "Tambah Alokasi Mengajar"}
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <Select
            label="Guru"
            value={formData.teacherId}
            onChange={(e) => setFormData({ ...formData, teacherId: e.target.value })}
            options={teachers.map((t) => ({
              value: t.id,
              label: `${t.code} - ${t.name}`,
            }))}
            placeholder="Pilih guru"
            required
          />

          <Select
            label="Mata Pelajaran"
            value={formData.subjectId}
            onChange={(e) => setFormData({ ...formData, subjectId: e.target.value })}
            options={subjects.map((s) => ({
              value: s.id,
              label: `${s.code} - ${s.name}`,
            }))}
            placeholder="Pilih mata pelajaran"
            required
          />

          <Select
            label="Kelas"
            value={formData.classId}
            onChange={(e) =>
              setFormData({
                ...formData,
                classId: e.target.value,
                jointClassIds: formData.jointClassIds?.filter((id) => id !== e.target.value),
              })
            }
            options={classes.map((c) => ({
              value: c.id,
              label: c.name,
            }))}
            placeholder="Pilih kelas"
            required
          />

          <Input
            label="Jumlah Jam per Minggu"
            type="number"
            value={String(formData.hoursPerWeek)}
            onChange={(e) =>
              setFormData({
                ...formData,
                hoursPerWeek: Number(e.target.value),
                sessionPattern: undefined,
              })
            }
            required
            min="1"
            max="20"
          />

          {formData.hoursPerWeek >= 2 && formData.hoursPerWeek <= 20 && (
            <Select
              label="Pola Sesi"
              value={formData.sessionPattern?.join("+") || ""}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  sessionPattern: e.target.value ? e.target.value.split("+").map(Number) : undefined,
                })
              }
              options={[
                { value: "", label: "Otomatis, ikut mode generate" },
                ...patternOptions(formData).map((p) => ({ value: p, label: p })),
              ]}
              helperText="Contoh: 2+2 berarti dua kali pertemuan, masing-masing 2 JP."
            />
          )}

          {formData.classId && classes.length > 1 && (
            <details open={!!formData.jointClassIds?.length}>
              <summary className="cursor-pointer text-sm font-medium text-gray-700">
                Kelas gabungan ({formData.jointClassIds?.length || 0} kelas lain)
              </summary>
              <p className="mt-1 text-sm text-gray-500">
                Kelas yang dicentang belajar bersama di jam yang sama dengan guru ini.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {classes
                  .filter((c) => c.id !== formData.classId)
                  .map((c) => {
                    const joint = formData.jointClassIds || [];
                    return (
                      <label
                        key={c.id}
                        className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-gray-300 px-3 text-sm text-gray-700"
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-teal-600"
                          checked={joint.includes(c.id)}
                          onChange={() =>
                            setFormData({
                              ...formData,
                              jointClassIds: joint.includes(c.id)
                                ? joint.filter((id) => id !== c.id)
                                : [...joint, c.id],
                            })
                          }
                        />
                        {c.name}
                      </label>
                    );
                  })}
              </div>
            </details>
          )}

          <div className="flex justify-end space-x-3 pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsModalOpen(false)}
            >
              Batal
            </Button>
            <Button type="submit" isLoading={isSubmitting}>
              Simpan
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={deleteDialog.isOpen}
        onClose={() => setDeleteDialog({ isOpen: false, allocationId: null })}
        onConfirm={handleDelete}
        title="Konfirmasi Hapus"
        message="Apakah Anda yakin ingin menghapus alokasi mengajar ini?"
        confirmText="Hapus"
        confirmVariant="danger"
      />

      <Modal
        isOpen={importResult.isOpen}
        onClose={() => setImportResult({ ...importResult, isOpen: false })}
        title="Hasil Import"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-700">
            Berhasil: <strong className="text-green-700">{importResult.imported}</strong> alokasi
            {importResult.errors.length > 0 && (
              <span>
                {" "}| Gagal: <strong className="text-red-700">{importResult.errors.length}</strong> baris
              </span>
            )}
          </p>

          {importResult.errors.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold text-red-800 mb-2">Detail Error:</h4>
              <div className="max-h-48 overflow-y-auto space-y-1">
                {importResult.errors.map((err, i) => (
                  <p key={i} className="text-xs text-red-700">
                    Baris {err.row}: {err.message}
                  </p>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end pt-2">
            <Button onClick={() => setImportResult({ ...importResult, isOpen: false })}>
              Tutup
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

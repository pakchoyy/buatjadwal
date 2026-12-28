/**
 * Time Slots Page - CRUD untuk slot waktu (70 rows, single table)
 */

"use client";

import { useState, useEffect, useRef } from "react";
import { Clock, Download, Pencil, Plus, Sunrise, Trash2, Upload, Wand2 } from "lucide-react";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Alert from "@/components/ui/Alert";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import SlotGeneratorModal from "@/components/time-slots/SlotGeneratorModal";
import MorningActivityModal from "@/components/time-slots/MorningActivityModal";
import { LocalDB } from "@/lib/db";
import { TimeSlot, AlertState, TimeSlotFormData, DAYS, DAY_LABELS, Day, SchoolLevel } from "@/lib/types";
import { getBreakLabel, getDayLabel, formatTimeRange } from "@/lib/utils";
import { downloadTemplate, parseExcelFile } from "@/lib/spreadsheet-import";
import { Analytics } from "@/lib/analytics";

export default function TimeSlotsPage() {
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [generatorLevel, setGeneratorLevel] = useState<SchoolLevel | null>(null);
  const [isActivityOpen, setIsActivityOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState<TimeSlot | null>(null);
  const [formData, setFormData] = useState<TimeSlotFormData>({
    schoolId: "",
    day: "monday",
    slotNumber: 1,
    startTime: "",
    endTime: "",
    isBreak: false,
  });
  const [alert, setAlert] = useState<AlertState>({
    show: false,
    type: "info",
    message: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{
    isOpen: boolean;
    slotId: string | null;
  }>({ isOpen: false, slotId: null });
  const [importResult, setImportResult] = useState<{
    isOpen: boolean;
    imported: number;
    errors: { row: number; message: string }[];
  }>({ isOpen: false, imported: 0, errors: [] });
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadTimeSlots();
  }, []);

  const loadTimeSlots = () => {
    const school = LocalDB.getSchool();
    if (school) {
      const data = LocalDB.listTimeSlots(school.id);
      // Sort by day (order) then by slotNumber
      const dayOrder = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
      data.sort((a, b) => {
        const dayDiff = dayOrder.indexOf(a.day) - dayOrder.indexOf(b.day);
        if (dayDiff !== 0) return dayDiff;
        return a.slotNumber - b.slotNumber;
      });
      setTimeSlots(data);
    }
  };

  const handleDownloadTemplate = () => {
    downloadTemplate(
      "Template_Import_Slot_Waktu.xlsx",
      ["Hari", "Slot", "Mulai", "Selesai", "Istirahat", "Kegiatan"],
      [
        ["Senin", "1", "07:00", "07:45", "Tidak", "Upacara"],
        ["Senin", "2", "07:45", "08:30", "Tidak", ""],
        ["Senin", "3", "08:30", "08:45", "Ya", ""],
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

      const dayMap: Record<string, Day> = {
        senin: "monday", selasa: "tuesday", rabu: "wednesday",
        kamis: "thursday", jumat: "friday", sabtu: "saturday",
      };

      const errors: { row: number; message: string }[] = [];
      let imported = 0;

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const hari = (row["hari"] || "").toLowerCase().trim();
        const slotStr = row["slot"] || "";
        const mulai = row["mulai"] || "";
        const selesai = row["selesai"] || "";
        const istirahat = (row["istirahat"] || "").toLowerCase().trim();

        const day = dayMap[hari];
        if (!day) {
          errors.push({ row: i + 2, message: `Hari tidak valid: ${hari}` });
          continue;
        }

        const slotNumber = parseInt(slotStr);
        if (isNaN(slotNumber)) {
          errors.push({ row: i + 2, message: "Slot harus berupa angka" });
          continue;
        }

        if (!mulai || !selesai) {
          errors.push({ row: i + 2, message: "Waktu mulai/selesai kosong" });
          continue;
        }

        const activityLabel = (row["kegiatan"] || "").trim() || undefined;
        const isBreak =
          !!activityLabel || istirahat === "ya" || istirahat === "1" || istirahat === "true";

        try {
          LocalDB.createTimeSlot({ schoolId: school.id, day, slotNumber, startTime: mulai, endTime: selesai, isBreak, activityLabel });
          imported++;
        } catch (err) {
          errors.push({ row: i + 2, message: err instanceof Error ? err.message : "Error" });
        }
      }

      setImportResult({ isOpen: true, imported, errors });
      loadTimeSlots();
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

    setEditingSlot(null);
    setFormData({
      schoolId: school.id,
      day: "monday",
      slotNumber: 1,
      startTime: "",
      endTime: "",
      isBreak: false,
    });
    setIsModalOpen(true);
  };

  const handleEdit = (slot: TimeSlot) => {
    setEditingSlot(slot);
    setFormData({
      schoolId: slot.schoolId,
      day: slot.day,
      slotNumber: slot.slotNumber,
      startTime: slot.startTime,
      endTime: slot.endTime,
      isBreak: slot.isBreak,
      activityLabel: slot.activityLabel,
    });
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      if (editingSlot) {
        LocalDB.updateTimeSlot(editingSlot.id, formData);
        setAlert({
          show: true,
          type: "success",
          message: "Slot waktu berhasil diperbarui",
        });
      } else {
        LocalDB.createTimeSlot(formData);
        Analytics.timeSlotCreated({
          page_name: "Time Slots",
          feature: "master_data",
        });
        setAlert({
          show: true,
          type: "success",
          message: "Slot waktu berhasil ditambahkan",
        });
      }

      setIsModalOpen(false);
      loadTimeSlots();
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
    if (!deleteDialog.slotId) return;

    try {
      LocalDB.deleteTimeSlot(deleteDialog.slotId);
      Analytics.timeSlotDeleted({
        page_name: "Time Slots",
        feature: "master_data",
      });
      setAlert({
        show: true,
        type: "success",
        message: "Slot waktu berhasil dihapus",
      });
      setDeleteDialog({ isOpen: false, slotId: null });
      loadTimeSlots();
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
            Tambah Slot
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              const school = LocalDB.getSchool();
              if (school) return setGeneratorLevel(school.level || "smp");
              setAlert({
                show: true,
                type: "error",
                message: "Silakan buat data sekolah terlebih dahulu",
              });
            }}
          >
            <Wand2 size={16} />
            Buat Otomatis
          </Button>
          {timeSlots.length > 0 && (
            <Button variant="secondary" onClick={() => setIsActivityOpen(true)}>
              <Sunrise size={16} />
              Pembiasaan Pagi
            </Button>
          )}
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
          {timeSlots.length === 0 ? (
            <div className="p-12 text-center">
              <div className="flex flex-col items-center gap-3">
                <Clock size={48} className="text-gray-300" />
                <p className="text-gray-500">Belum ada data slot waktu</p>
                <p className="text-sm text-gray-400">
                  Klik tombol &quot;Tambah Slot&quot; di atas untuk memulai
                </p>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Hari
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Slot
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Waktu
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Jenis
                    </th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {timeSlots.map((slot, index) => (
                    <tr
                      key={slot.id}
                      className={index % 2 === 0 ? "bg-white" : "bg-gray-50"}
                    >
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                        {getDayLabel(slot.day)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {slot.slotNumber}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {formatTimeRange(slot.startTime, slot.endTime)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        {slot.isBreak ? (
                          <span className="px-2 py-1 text-xs font-medium rounded-full bg-yellow-100 text-yellow-800">
                            {getBreakLabel(slot)}
                          </span>
                        ) : (
                          <span className="text-gray-500">Pelajaran</span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleEdit(slot)}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors"
                            title="Edit slot waktu"
                          >
                            <Pencil size={14} />
                            Edit
                          </button>
                          <button
                            onClick={() => setDeleteDialog({ isOpen: true, slotId: slot.id })}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 transition-colors"
                            title="Hapus slot waktu"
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
          Total: {timeSlots.length} slot waktu
        </div>
        <div className="mt-3 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          💡 <strong>Tip:</strong> Tambah hari Sabtu jika sekolah Anda ada kegiatan sampai Sabtu.
        </div>
      </div>

      {/* Form Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingSlot ? "Edit Slot Waktu" : "Tambah Slot Waktu"}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <Select
            label="Hari"
            value={formData.day}
            onChange={(e) => setFormData({ ...formData, day: e.target.value as any })}
            options={DAYS.map((day) => ({
              value: day,
              label: DAY_LABELS[day],
            }))}
            required
          />

          <Input
            label="Nomor Slot"
            type="number"
            value={String(formData.slotNumber)}
            onChange={(e) => setFormData({ ...formData, slotNumber: Number(e.target.value) })}
            required
            min="1"
          />

          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Waktu Mulai"
              type="time"
              value={formData.startTime}
              onChange={(e) => setFormData({ ...formData, startTime: e.target.value })}
              required
            />

            <Input
              label="Waktu Selesai"
              type="time"
              value={formData.endTime}
              onChange={(e) => setFormData({ ...formData, endTime: e.target.value })}
              required
            />
          </div>

          <Select
            label="Jenis Slot"
            value={
              !formData.isBreak ? "lesson" : formData.activityLabel === undefined ? "break" : "activity"
            }
            onChange={(e) =>
              setFormData({
                ...formData,
                isBreak: e.target.value !== "lesson",
                activityLabel: e.target.value === "activity" ? "" : undefined,
              })
            }
            options={[
              { value: "lesson", label: "Jam pelajaran" },
              { value: "break", label: "Istirahat" },
              { value: "activity", label: "Kegiatan (upacara, pembiasaan, dll.)" },
            ]}
          />

          {formData.activityLabel !== undefined && (
            <Input
              label="Nama Kegiatan"
              value={formData.activityLabel}
              onChange={(e) => setFormData({ ...formData, activityLabel: e.target.value })}
              required
              placeholder="Contoh: Upacara, 7KAIH, Pramuka"
            />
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

      {generatorLevel && (
        <SlotGeneratorModal
          level={generatorLevel}
          hasSlots={timeSlots.length > 0}
          onClose={() => setGeneratorLevel(null)}
          onSubmit={(slots) => {
            const school = LocalDB.getSchool();
            if (!school) return;
            LocalDB.replaceDaySlots(school.id, slots);
            setGeneratorLevel(null);
            loadTimeSlots();
            setAlert({ show: true, type: "success", message: `${slots.length} slot waktu dibuat.` });
          }}
        />
      )}

      {isActivityOpen && (
        <MorningActivityModal
          days={DAYS.filter((day) => timeSlots.some((s) => s.day === day))}
          onClose={() => setIsActivityOpen(false)}
          onSubmit={(days, label, minutes) => {
            const school = LocalDB.getSchool();
            if (!school) return;
            LocalDB.insertMorningActivity(school.id, days, label, minutes);
            setIsActivityOpen(false);
            loadTimeSlots();
            setAlert({
              show: true,
              type: "success",
              message: `${label} ditambahkan. Jam pelajaran di hari itu mundur ${minutes} menit.`,
            });
          }}
        />
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={deleteDialog.isOpen}
        onClose={() => setDeleteDialog({ isOpen: false, slotId: null })}
        onConfirm={handleDelete}
        title="Konfirmasi Hapus"
        message="Apakah Anda yakin ingin menghapus slot waktu ini?"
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
            Berhasil: <strong className="text-green-700">{importResult.imported}</strong> slot waktu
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

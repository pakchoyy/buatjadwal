"use client";

import { useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import Alert from "@/components/ui/Alert";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import { LocalDB } from "@/lib/db";
import { Room } from "@/lib/types";

interface RoomManagerProps {
  schoolId: string;
  rooms: Room[];
  onChange: () => void;
  onClose: () => void;
}

export default function RoomManager({ schoolId, rooms, onChange, onClose }: RoomManagerProps) {
  const [editingId, setEditingId] = useState<string>();
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState("1");
  const [error, setError] = useState("");

  const reset = () => {
    setEditingId(undefined);
    setName("");
    setCapacity("1");
    setError("");
  };

  const run = (action: () => void) => {
    try {
      action();
      reset();
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan");
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Ruangan Khusus">
      <div className="space-y-4">
        <p className="text-sm text-gray-600">
          Untuk ruangan yang dipakai bergantian, misalnya Lab Komputer atau Lapangan. Setelah
          dibuat, pilih ruangannya di form mata pelajaran.
        </p>
        {error && <Alert type="error" message={error} onClose={() => setError("")} />}

        {rooms.length > 0 && (
          <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
            {rooms.map((room) => (
              <li key={room.id} className="flex items-center gap-2 py-1 pl-3 pr-1 text-sm">
                <span className="flex-1 text-gray-900">
                  {room.name}
                  <span className="ml-2 text-gray-500">{room.capacity} kelas sekaligus</span>
                </span>
                <button
                  type="button"
                  aria-label={`Edit ${room.name}`}
                  onClick={() => {
                    setEditingId(room.id);
                    setName(room.name);
                    setCapacity(String(room.capacity));
                    setError("");
                  }}
                  className="grid h-11 w-11 place-items-center rounded-lg text-blue-700 hover:bg-blue-50"
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  aria-label={`Hapus ${room.name}`}
                  onClick={() => run(() => LocalDB.deleteRoom(room.id))}
                  className="grid h-11 w-11 place-items-center rounded-lg text-red-700 hover:bg-red-50"
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(() => LocalDB.saveRoom({ schoolId, name, capacity: Number(capacity) }, editingId));
          }}
          className="space-y-4"
        >
          <Input
            label="Nama Ruangan"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Lab Komputer"
            required
          />
          <Input
            label="Bisa dipakai berapa kelas sekaligus?"
            type="number"
            min="1"
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
            required
          />
          <div className="flex justify-end gap-3">
            {editingId && (
              <Button type="button" variant="secondary" onClick={reset}>
                Batal
              </Button>
            )}
            <Button type="submit">{editingId ? "Simpan" : "Tambah Ruangan"}</Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

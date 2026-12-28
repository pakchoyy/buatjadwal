import { QualityScore } from "@/lib/schedule-engine";

export default function QualityPanel({ quality }: { quality: QualityScore }) {
  const tone =
    quality.score >= 85 ? "text-emerald-800" : quality.score >= 65 ? "text-amber-800" : "text-red-800";
  return (
    <details className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-800">
      <summary className="cursor-pointer">
        Skor kualitas <strong className={`text-base ${tone}`}>{quality.score}/100</strong>
      </summary>
      <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {quality.details.map((d) => (
          <div key={d.label} className="flex justify-between gap-4">
            <dt>{d.label}</dt>
            <dd className="font-semibold">{d.count}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

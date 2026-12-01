import GarmentMockup from "./GarmentMockup";
import { Shirt } from "lucide-react";

export default function ProductPreview({ side, color, artwork, colorName }) {
  return (
    <section className="product-preview rounded-2xl border border-purple-100 bg-white p-4 shadow-sm" aria-label={`${side} product preview`}>
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="font-bold">Live product preview</h2>
          <p className="text-xs text-gray-500">{side} · {colorName} classic tee</p>
        </div>
        <Shirt size={19} className="text-violet-600" aria-hidden="true" />
      </div>
      <div className="preview-stage relative mx-auto aspect-square w-full max-w-[440px] overflow-hidden rounded-xl bg-gradient-to-br from-slate-100 via-white to-violet-50">
        <GarmentMockup side={side === "front" ? "front" : "back"} color={color} artwork={artwork} />
        <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-white/90 px-3 py-1 text-[11px] font-semibold tracking-wide text-gray-600 shadow-sm">{side.toUpperCase()} VIEW</span>
      </div>
      <p className="mt-2 text-center text-xs text-gray-400">Illustrated mockup · artwork placement preview</p>
    </section>
  );
}

import { useEffect, useState } from "react";
import { Shadow } from "fabric";

const fonts = ["Arial", "Roboto", "Montserrat", "Poppins", "Oswald", "Bebas Neue", "Playfair Display", "Lato"];
const fontUrls = {
  Roboto: "Roboto:wght@400;700", Montserrat: "Montserrat:wght@400;700", Poppins: "Poppins:wght@400;700",
  Oswald: "Oswald:wght@400;700", "Bebas Neue": "Bebas+Neue", "Playfair Display": "Playfair+Display:wght@400;700", Lato: "Lato:wght@400;700"
};
const field = "w-full rounded-lg border border-gray-200 px-2.5 py-2 text-sm disabled:bg-gray-50 disabled:text-gray-400";

export default function TypographyPanel({ canvas, onChange }) {
  const [selection, setSelection] = useState({ object: null, revision: 0 });
  useEffect(() => {
    if (!canvas) return;
    const sync = () => setSelection({ object: canvas.getActiveObject() || null, revision: Date.now() });
    ["selection:created", "selection:updated", "selection:cleared"].forEach((event) => canvas.on(event, sync));
    canvas.on("object:modified", sync);
    sync();
    return () => {
      ["selection:created", "selection:updated", "selection:cleared"].forEach((event) => canvas.off(event, sync));
      canvas.off("object:modified", sync);
    };
  }, [canvas]);
  const obj = canvas?.getActiveObject();
  const selectedObject = obj === selection.object ? selection.object : obj;
  const active = selectedObject?.type === "i-text" ? selectedObject : null;
  const value = (key, fallback) => active?.[key] ?? fallback;
  const change = (props) => active && onChange(active, props);
  const font = async (family) => {
    if (fontUrls[family]) {
      try {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = `https://fonts.googleapis.com/css2?family=${fontUrls[family]}&display=swap`;
        if (!document.querySelector(`link[href="${link.href}"]`)) document.head.append(link);
        await document.fonts.load(`16px "${family}"`);
      } catch { /* Canvas falls back to the requested family when unavailable. */ }
    }
    change({ fontFamily: family });
  };
  const shadow = active?.shadow;
  const applyShadow = (key, val) => {
    const state = { color: shadow?.color || "#000000", blur: shadow?.blur ?? 8, offsetX: shadow?.offsetX ?? 2, offsetY: shadow?.offsetY ?? 2, [key]: val };
    change({ shadow: new Shadow(state) });
  };
  const numberValue = (event) => event.target.value === "" ? 0 : Number(event.target.value);
  return <section className="mt-5 border-t border-gray-100 pt-5" aria-label="Typography settings">
    <h3 className="font-bold text-sm">Typography</h3>
    {!active && <p className="mt-2 rounded-lg bg-gray-50 p-3 text-xs text-gray-500">Select a text layer on the canvas or in Layers to edit typography.</p>}
    <div className="mt-3 space-y-3">
      <label htmlFor="typography-font-family" className="block text-xs font-semibold">Font family<select id="typography-font-family" name="fontFamily" className={`${field} mt-1`} disabled={!active} value={value("fontFamily", "Arial")} onChange={(e) => font(e.target.value)}>{fonts.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label htmlFor="typography-font-size" className="block text-xs font-semibold">Size<input id="typography-font-size" name="fontSize" className={`${field} mt-1`} type="number" min="1" max="300" disabled={!active} value={value("fontSize", 28)} onChange={(e) => change({ fontSize: Math.max(1, Number(e.target.value)) })}/></label>
      <div className="flex gap-2" role="group" aria-label="Text style">{[["Bold", "fontWeight", value("fontWeight", "normal") === "bold" ? "normal" : "bold"], ["Italic", "fontStyle", value("fontStyle", "normal") === "italic" ? "normal" : "italic"], ["Underline", "underline", !value("underline", false)]].map(([label, key, val]) => <button type="button" key={label} title={label} aria-label={label} aria-pressed={key === "fontWeight" ? value(key, "normal") === "bold" : key === "fontStyle" ? value(key, "normal") === "italic" : value(key, false)} disabled={!active} onClick={() => change({ [key]: val })} className="flex-1 rounded-lg border border-gray-200 p-2 text-xs font-semibold disabled:opacity-40">{label}</button>)}</div>
      <label htmlFor="typography-alignment" className="block text-xs font-semibold">Alignment<select id="typography-alignment" name="textAlign" className={`${field} mt-1`} disabled={!active} value={value("textAlign", "left")} onChange={(e) => change({ textAlign: e.target.value })}>{["left", "center", "right"].map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}</select></label>
      <label htmlFor="typography-letter-spacing" className="block text-xs font-semibold">Letter spacing (px)<input id="typography-letter-spacing" name="charSpacing" className={`${field} mt-1`} type="number" step="0.1" min="-20" max="100" disabled={!active} value={active ? Number((active.charSpacing * active.fontSize / 1000).toFixed(2)) : 0} onChange={(e) => change({ charSpacing: numberValue(e) * 1000 / active.fontSize })}/></label>
      <label htmlFor="typography-line-height" className="block text-xs font-semibold">Line height<input id="typography-line-height" name="lineHeight" className={`${field} mt-1`} type="number" step="0.1" min="0.5" max="4" disabled={!active} value={value("lineHeight", 1.16)} onChange={(e) => change({ lineHeight: numberValue(e) })}/></label>
      <div className="grid grid-cols-2 gap-2"><label htmlFor="typography-text-color" className="text-xs font-semibold">Text color<input id="typography-text-color" name="fill" title="Text color" className={`${field} mt-1 h-10 p-1`} type="color" disabled={!active} value={typeof value("fill", "#7c3aed") === "string" ? value("fill", "#7c3aed") : "#7c3aed"} onChange={(e) => change({ fill: e.target.value })}/></label><label htmlFor="typography-opacity" className="text-xs font-semibold">Opacity<input id="typography-opacity" name="opacity" className={`${field} mt-1`} type="number" step="0.1" min="0" max="1" disabled={!active} value={value("opacity", 1)} onChange={(e) => change({ opacity: Math.min(1, Math.max(0, numberValue(e))) })}/></label></div>
      <details><summary className="cursor-pointer text-xs font-semibold">Stroke &amp; shadow effects</summary><div className="mt-3 space-y-2">
        <label htmlFor="typography-outline-enabled" className="flex items-center gap-2 text-xs"><input id="typography-outline-enabled" name="outlineEnabled" type="checkbox" disabled={!active} checked={Boolean(value("stroke", null) && value("strokeWidth", 0))} onChange={(e) => change({ stroke: e.target.checked ? "#111827" : null, strokeWidth: e.target.checked ? 2 : 0 })}/> Enable outline</label>
        <label htmlFor="typography-stroke-color" className="block text-xs">Stroke color<input id="typography-stroke-color" name="stroke" className={`${field} mt-1 h-9 p-1`} type="color" disabled={!active} value={value("stroke", "#111827") || "#111827"} onChange={(e) => change({ stroke: e.target.value, strokeWidth: value("strokeWidth", 0) || 2 })}/></label>
        <label htmlFor="typography-stroke-width" className="block text-xs">Stroke width<input id="typography-stroke-width" name="strokeWidth" className={`${field} mt-1`} type="number" min="0" max="20" disabled={!active} value={value("strokeWidth", 0)} onChange={(e) => change({ strokeWidth: Number(e.target.value), stroke: Number(e.target.value) ? value("stroke", "#111827") : null })}/></label>
        <label htmlFor="typography-shadow-color" className="block text-xs">Shadow color<input id="typography-shadow-color" name="shadowColor" className={`${field} mt-1 h-9 p-1`} type="color" disabled={!active} value={shadow?.color || "#000000"} onChange={(e) => applyShadow("color", e.target.value)}/></label>
        <label htmlFor="typography-shadow-enabled" className="flex items-center gap-2 text-xs"><input id="typography-shadow-enabled" name="shadowEnabled" type="checkbox" disabled={!active} checked={Boolean(shadow)} onChange={(e) => change({ shadow: e.target.checked ? new Shadow({ color: "#000000", blur: 8, offsetX: 2, offsetY: 2 }) : null })}/> Enable shadow</label>
        {[ ["Blur", "blur", 30], ["Offset X", "offsetX", 30], ["Offset Y", "offsetY", 30] ].map(([label, key, max]) => <label htmlFor={`typography-shadow-${key}`} className="block text-xs" key={key}>{label}<input id={`typography-shadow-${key}`} name={`shadow${key}`} className={`${field} mt-1`} type="number" min={key === "blur" ? 0 : -max} max={max} disabled={!active || !shadow} value={shadow?.[key] ?? 0} onChange={(e) => applyShadow(key, Number(e.target.value))}/></label>)}
      </div></details>
    </div>
  </section>;
}

import { useState, useCallback, useMemo } from "react";
import { Loader2, AlertCircle, Sparkles, Wand2 } from "lucide-react";
import { aiClient } from "../../services/aiClient.js";
import { AIProviderError } from "../../services/aiProvider.js";

export default function ImproveTab({ canvas, side, selectedObject }) {
  const [instruction, setInstruction] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [suggestions, setSuggestions] = useState(null);

  const objectType = selectedObject?.type || "none";

  const handleGetSuggestions = useCallback(async () => {
    if (!instruction.trim()) return;
    setError(null);
    setSuggestions(null);
    setLoading(true);

    const dims = canvas ? { width: canvas.getWidth(), height: canvas.getHeight() } : { width: 280, height: 300 };

    try {
      const result = await aiClient.getSuggestions({
        instruction: instruction.trim(),
        objectType,
        dimensions: dims,
        side,
      });
      setSuggestions(result.suggestions);
    } catch (err) {
      if (err instanceof AIProviderError) {
        setError(err.message || "Suggestions request failed.");
      } else {
        setError("Suggestions request failed. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }, [instruction, objectType, side, canvas]);

  const parseSuggestions = (text) => {
    if (!text) return [];
    return text
      .split(/\n\s*\n/)
      .map((block) => block.trim())
      .filter(Boolean)
      .map((block) => {
        const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
        const first = lines[0] || "";
        const categoryMatch = first.match(/^#?\s*([^*-:]+?)[*-:]/);
        const category = categoryMatch ? categoryMatch[1].trim() : "General";
        const reason = lines.slice(1).join(" ") || first;
        return { category, reason, block };
      });
  };

  const parsed = useMemo(() => parseSuggestions(suggestions), [suggestions]);

  return (
    <section className="space-y-5">
      <div className="border rounded-xl p-4 bg-violet-50 border-violet-100">
        <div className="flex items-center gap-2 mb-3">
          <Wand2 size={18} className="text-violet-600" />
          <h3 className="font-bold text-sm text-violet-900">Improve Design</h3>
        </div>
        <p className="text-xs text-violet-700 mb-3">
          Get AI suggestions to improve your T-shirt design. Image editing is not available on the free tier — suggestions are recommendations you apply yourself.
        </p>

        <div className="flex items-center gap-3 mb-4">
          <span className="text-xs font-semibold text-gray-700">Side:</span>
          <span className="px-2 py-1 rounded bg-gray-100 text-gray-700 text-xs font-medium">{side.charAt(0).toUpperCase() + side.slice(1)}</span>
          <span className="text-xs font-semibold text-gray-700">Selected:</span>
          <span className="px-2 py-1 rounded bg-gray-100 text-gray-700 text-xs font-medium capitalize">
            {objectType === "none" ? "None (general advice)" : objectType}
          </span>
        </div>

        <label className="block text-xs font-semibold text-gray-700 mb-1">Improvement request</label>
        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="e.g. make this more professional, improve text alignment, suggest better colors"
          rows={3}
          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500 outline-none disabled:opacity-60"
          disabled={loading}
        ></textarea>

        <button
          onClick={handleGetSuggestions}
          disabled={loading || !instruction.trim()}
          className={`w-full py-3 rounded-xl font-bold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
            loading
              ? "bg-gray-200 text-gray-400"
              : "bg-violet-600 text-white hover:bg-violet-700"
          }`}
        >
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <Loader2 size={18} className="animate-spin" />
              Getting suggestions...
            </span>
          ) : (
            <span>Get Suggestions</span>
          )}
        </button>

        {error && (
          <div className="mt-3 p-3 rounded-lg bg-red-50 border border-red-100">
            <div className="flex items-center gap-2 mb-1">
              <AlertCircle size={16} className="text-red-600" />
              <span className="text-sm font-medium text-red-800">Error</span>
            </div>
            <p className="text-xs text-red-700">{error}</p>
          </div>
        )}
      </div>

      {suggestions && (
        <section className="border rounded-xl p-4 bg-white border-gray-200">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-sm text-gray-800">
              <Sparkles size={16} className="mr-2 text-violet-600" /> AI Suggestions
            </h3>
            <span className="text-xs text-gray-500">Recommendations — apply manually in the editor</span>
          </div>

          {parsed.length > 0 ? (
            <div className="space-y-3">
              {parsed.map((s, i) => (
                <div key={i} className="p-3 rounded-lg border border-gray-100 bg-gray-50">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[10px] font-bold uppercase text-violet-600 bg-violet-50 px-2 py-0.5 rounded">{s.category}</span>
                    <span className="text-[10px] text-gray-400 ml-auto">Suggestion {i + 1}</span>
                  </div>
                  <p className="text-sm text-gray-800">{s.reason}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 rounded-lg border border-gray-200 bg-gray-50">
              <p className="text-sm text-gray-800 whitespace-pre-wrap">{suggestions}</p>
            </div>
          )}

          <p className="mt-3 text-xs text-gray-500">
            These are suggestions only. No changes are made to your design automatically. Use the Text, Typography, and Layers panels to apply changes you like.
          </p>
        </section>
      )}
    </section>
  );
}

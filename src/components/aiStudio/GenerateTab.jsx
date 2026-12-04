import { useState, useCallback, useEffect, useRef } from "react";
import { Sparkles, Loader2, AlertCircle, LogIn } from "lucide-react";
import { aiClient } from "../../services/aiClient.js";
import { AIProviderError } from "../../services/aiProvider.js";
import AIArtworkGallery from "./AIArtworkGallery";

const styles = ["Typography", "Minimal", "Streetwear", "Cartoon", "Vintage", "Abstract", "Artistic"];

function revokeUrlIfValid(url) {
  if (url && typeof url === "string" && url.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revocation errors
    }
  }
}

function revokeArtworkUrls(artwork) {
  if (artwork.url) revokeUrlIfValid(artwork.url);
  if (artwork.blobUrl) revokeUrlIfValid(artwork.blobUrl);
}

export default function GenerateTab({ onAddArtworkToCanvas, isAuthenticated, wallet, onLogin }) {
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState("Minimal");
  const [placement, setPlacement] = useState("front");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState(null);
  const [artworks, setArtworks] = useState([]);
  const [selectedArt, setSelectedArt] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  // Track which artwork is currently displayed in the editor preview
  const displayedArtRef = useRef(null);
  // Track which artwork is currently added to editor (so we don't revoke its URL)
  const editorArtRef = useRef(null);

  const canGenerate = isAuthenticated && wallet && wallet.totalAvailable > 0;

  // Revoke URLs for artworks that are no longer referenced
  const revokeArtworkUrlsIfNeeded = useCallback((artwork) => {
    // Don't revoke if this artwork is currently displayed in preview
    if (displayedArtRef.current === artwork) return;
    // Don't revoke if this artwork is currently in the editor
    if (editorArtRef.current === artwork) return;
    revokeArtworkUrls(artwork);
  }, []);

  // Cleanup all tracked URLs on unmount
  useEffect(() => {
    return () => {
      artworks.forEach(revokeArtworkUrls);
    };
  }, [artworks]);

  const handleGenerate = useCallback(async () => {
    if (!isAuthenticated) {
      if (onLogin) onLogin();
      return;
    }
    if (!prompt.trim()) return;
    if (!canGenerate) {
      setError("Insufficient credits. You need at least 1 credit to generate.");
      return;
    }
    setError(null);
    setGenerating(true);

    try {
      const result = await aiClient.generateImage({
        prompt: prompt.trim(),
        style,
        placement,
        seed: Math.floor(Math.random() * 1000000),
        idempotencyKey,
      });

      const url = URL.createObjectURL(result.blob);
      const newArt = {
        id: `ai-${Date.now()}`,
        prompt: prompt.trim(),
        style,
        placement,
        url,
        blob: result.blob,
        createdAt: Date.now(),
      };

      setArtworks(prev => [newArt, ...prev]);
      setSelectedArt(newArt);
      setIdempotencyKey(crypto.randomUUID());
    } catch (err) {
      if (err instanceof AIProviderError) {
        setError(err.message || "Image generation failed.");
      } else {
        setError("Image generation failed. Please try again.");
      }
    } finally {
      setGenerating(false);
    }
  }, [prompt, style, placement, isAuthenticated, canGenerate, idempotencyKey, onLogin]);

  const handleAddToEditor = useCallback((art) => {
    if (onAddArtworkToCanvas) {
      editorArtRef.current = art;
      onAddArtworkToCanvas(art);
    }
  }, [onAddArtworkToCanvas]);

  const handleGenerateAgain = useCallback(() => {
    setError(null);
    // Revoke the currently selected artwork since we're generating a new one
    if (selectedArt) {
      revokeArtworkUrlsIfNeeded(selectedArt);
    }
    setSelectedArt(null);
    setIdempotencyKey(crypto.randomUUID());
  }, [selectedArt, revokeArtworkUrlsIfNeeded]);

  const handleRemoveArtwork = useCallback((artworkToRemove) => {
    setArtworks(prev => {
      const artwork = prev.find(a => a.id === artworkToRemove.id);
      if (artwork) {
        revokeArtworkUrlsIfNeeded(artwork);
      }
      return prev.filter(a => a.id !== artworkToRemove.id);
    });
    if (selectedArt?.id === artworkToRemove.id) {
      setSelectedArt(null);
    }
  }, [revokeArtworkUrlsIfNeeded, selectedArt?.id]);

  const handleSelectArtwork = useCallback((artwork) => {
    // Update displayed artwork reference
    displayedArtRef.current = artwork;
    setSelectedArt(artwork);
  }, []);

  const generateDisabled = generating || !prompt.trim() || !isAuthenticated || !canGenerate;

  return (
    <section className="space-y-5">
      <div className="border rounded-xl p-4 bg-violet-50 border-violet-100">
        <div className="flex items-center gap-2 mb-3">
          <Sparkles size={18} className="text-violet-600" />
          <h3 className="font-bold text-sm text-violet-900">Generate Design</h3>
        </div>

        {!isAuthenticated && (
          <div className="bg-amber-50 rounded-lg p-3 border border-amber-100 mb-4">
            <div className="flex items-center gap-2 mb-2">
              <LogIn size={16} className="text-amber-700" />
              <span className="text-xs font-semibold text-amber-800">Sign in required</span>
            </div>
            <p className="text-xs text-amber-700">
              Please sign in to generate AI artwork. New accounts receive 6 free credits.
            </p>
            <button
              onClick={() => onLogin?.()}
              className="mt-3 w-full py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 transition"
            >
              Sign in to generate
            </button>
          </div>
        )}

        {isAuthenticated && !canGenerate && wallet && (
          <div className="bg-red-50 rounded-lg p-3 border border-red-100 mb-4">
            <div className="flex items-center gap-2 mb-2">
              <AlertCircle size={16} className="text-red-600" />
              <span className="text-xs font-semibold text-red-800">Insufficient credits</span>
            </div>
            <p className="text-xs text-red-700">
              You have {wallet.totalAvailable} credit(s) available. You need at least 1 credit to generate.
            </p>
          </div>
        )}

        <p className="text-xs text-violet-700 mb-3">
          Create T-shirt artwork from a text prompt. Each generation costs 1 credit.
        </p>

        <label className="block text-xs font-semibold text-gray-700 mb-1">Prompt</label>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="e.g. minimalist mountain logo, vintage sunset, streetwear tiger"
          rows={3}
          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500 outline-none disabled:opacity-60"
          disabled={generating || !isAuthenticated || !canGenerate}
        ></textarea>

        <div className="grid grid-cols-2 gap-3 mt-4">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Style</label>
            <div className="flex gap-2">
              {styles.map((s) => (
                <button
                  key={s}
                  onClick={() => setStyle(s)}
                  disabled={generating || !isAuthenticated || !canGenerate}
                  className={`flex-1 px-2 py-2 rounded-lg text-xs font-medium border transition-all ${
                    style === s
                      ? "bg-violet-600 text-white border-violet-600"
                      : "bg-white text-gray-700 border-gray-200 hover:border-gray-300"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Placement</label>
            <div className="flex gap-2">
              {["front", "back"].map((p) => (
                <button
                  key={p}
                  onClick={() => setPlacement(p)}
                  disabled={generating || !isAuthenticated || !canGenerate}
                  className={`flex-1 px-2 py-2 rounded-lg text-xs font-medium border transition-all ${
                    placement === p
                      ? "bg-violet-600 text-white border-violet-600"
                      : "bg-white text-gray-700 border-gray-200 hover:border-gray-300"
                  }`}
                >
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          onClick={handleGenerate}
          disabled={generateDisabled}
          className={`w-full py-3 rounded-xl font-bold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
            generating
              ? "bg-gray-200 text-gray-400"
              : !isAuthenticated
                ? "bg-gray-200 text-gray-400"
                : !canGenerate
                  ? "bg-red-100 text-red-500"
                  : "bg-violet-600 text-white hover:bg-violet-700"
          }`}
        >
          {generating ? (
            <span className="flex items-center justify-center gap-2">
              <Loader2 size={18} className="animate-spin" />
              Generating...
            </span>
          ) : !isAuthenticated ? (
            <span>Sign in to generate</span>
          ) : !canGenerate ? (
            <span>Insufficient credits</span>
          ) : (
            <span>Generate Design</span>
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

        {selectedArt && !generating && (
          <div className="mt-4 border rounded-xl p-3 bg-white border-gray-200">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-gray-700">Preview</span>
              <button
                onClick={handleGenerateAgain}
                className="text-xs text-violet-600 hover:text-violet-700 underline"
              >
                Generate again
              </button>
            </div>
            <div className="flex items-center gap-3">
              <img src={selectedArt.url} alt="generated preview" className="w-24 h-24 rounded-lg object-cover border border-gray-200" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-gray-800 truncate">{selectedArt.prompt}</div>
                <div className="text-xs text-gray-500">
                  {selectedArt.style} · {selectedArt.placement}
                </div>
              </div>
              <button
                onClick={() => handleAddToEditor(selectedArt)}
                className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700 transition"
              >
                Add to Editor
              </button>
            </div>
          </div>
        )}
      </div>

      <AIArtworkGallery
        artworks={artworks}
        onSelect={handleSelectArtwork}
        onAddToEditor={handleAddToEditor}
        onRemove={handleRemoveArtwork}
        selectedId={selectedArt?.id}
      />
    </section>
  );
}

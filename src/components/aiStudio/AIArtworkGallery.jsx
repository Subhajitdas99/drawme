import { X, Image, Sparkles, Plus, Trash2 } from "lucide-react";

export default function AIArtworkGallery({ artworks, onSelect, onAddToEditor, onRemove, loading, selectedId }) {
  return (
    <section className="mt-6 border-t border-gray-200 pt-6">
      <h3 className="font-bold text-sm mb-3 flex items-center gap-2">
        <Image size={16} /> Generated Artwork
      </h3>
      {loading && (
        <p className="text-sm text-gray-500">Preparing gallery...</p>
      )}
      {artworks.length === 0 && !loading && (
        <p className="text-sm text-gray-500">No generated artwork yet. Create some in the Generate tab.</p>
      )}
      {artworks.map((art) => (
        <div
          key={art.id}
          className={`flex items-center gap-3 p-3 rounded-xl border transition-all ${
            selectedId === art.id
              ? "border-violet-500 bg-violet-50 shadow-sm"
              : "border-gray-200 bg-white hover:border-gray-300"
          }`}
        >
          <div className="flex-shrink-0 w-16 h-16 rounded-lg bg-gray-100 overflow-hidden flex items-center justify-center">
            <img
              src={art.url}
              alt="generated preview"
              className="w-full h-full object-cover"
              loading="lazy"
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm truncate font-medium text-gray-800">{art.prompt}</div>
            <div className="text-[10px] text-gray-400 truncate">
              {art.style} · {art.placement.charAt(0).toUpperCase() + art.placement.slice(1)}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onSelect(art)}
              aria-label={selectedId === art.id ? "Deselect artwork" : "Select artwork"}
              className={`p-1.5 rounded-lg transition-all ${
                selectedId === art.id
                  ? "bg-violet-100 text-violet-700"
                  : "text-gray-500 hover:text-violet-600 hover:bg-violet-50"
              }`}
            >
              {selectedId === art.id ? <X size={16} /> : <Plus size={16} />}
            </button>
            <button
              onClick={() => onAddToEditor(art)}
              disabled={loading}
              aria-label="Add to editor"
              className="p-1.5 rounded-lg text-violet-600 hover:bg-violet-50 transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Sparkles size={16} />
            </button>
            <button
              onClick={() => onRemove(art)}
              disabled={loading}
              aria-label="Remove artwork"
              className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Trash2 size={16} />
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

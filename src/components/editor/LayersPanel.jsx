import { useEffect, useState } from "react";

export default function LayersPanel({ canvas, side }) {
  const [layers, setLayers] = useState([]);
  const [selectedLayerId, setSelectedLayerId] = useState(null);

  const GUIDE_ID = "__printable_guide__";

  useEffect(() => {
    if (!canvas) return;

    const updateLayers = () => {
      const objects = canvas.getObjects();
      const newLayers = objects
        .filter((obj) => obj.id !== GUIDE_ID)
        .map((obj, index) => {
          const id = obj.id || `obj-${index}`;
          if (!obj.id) obj.id = id;
          return {
            id,
            name:
              obj.type === "i-text"
                ? obj.text || "Text Layer"
                : obj.type === "image"
                ? "Image Layer"
                : "Object Layer",
            type: obj.type,
            visible: obj.visible !== false,
            locked: obj.locked === true,
            selected: obj === canvas.getActiveObject(),
          };
        });
      setLayers(newLayers);
    };

    const handleSelection = () => {
      const active = canvas.getActiveObject();
      setSelectedLayerId(active ? active.id : null);
      updateLayers();
    };

    canvas.on("object:added", updateLayers);
    canvas.on("object:removed", updateLayers);
    canvas.on("object:modified", updateLayers);
    canvas.on("selection:created", handleSelection);
    canvas.on("selection:updated", handleSelection);
    canvas.on("selection:cleared", handleSelection);

    updateLayers();

    return () => {
      canvas.off("object:added", updateLayers);
      canvas.off("object:removed", updateLayers);
      canvas.off("object:modified", updateLayers);
      canvas.off("selection:created", handleSelection);
      canvas.off("selection:updated", handleSelection);
      canvas.off("selection:cleared", handleSelection);
    };
  }, [canvas, side]);

  const deselectLayer = () => {
    if (!canvas) return;
    canvas.discardActiveObject();
    canvas.renderAll();
    setSelectedLayerId(null);
  };

  const toggleVisibility = (objId) => {
    if (!canvas) return;
    const obj = canvas.getObjects().find((o) => o.id === objId);
    if (obj) {
      obj.set("visible", !obj.visible);
      canvas.renderAll();
    }
  };

  const toggleLock = (objId) => {
    if (!canvas) return;
    const obj = canvas.getObjects().find((o) => o.id === objId);
    if (obj) {
      const newLocked = !obj.locked;
      obj.set("locked", newLocked);
      obj.set("selectable", !newLocked);
      obj.set("evented", !newLocked);
      canvas.renderAll();
    }
  };

  const deleteLayer = (objId) => {
    if (!canvas) return;
    const obj = canvas.getObjects().find((o) => o.id === objId);
    if (obj) {
      canvas.remove(obj);
      canvas.discardActiveObject();
      canvas.renderAll();
    }
  };

  const bringForward = (objId) => {
    if (!canvas) return;
    const obj = canvas.getObjects().find((o) => o.id === objId);
    if (obj) {
      canvas.bringObjectForward(obj);
      canvas.renderAll();
    }
  };

  const sendBackward = (objId) => {
    if (!canvas) return;
    const obj = canvas.getObjects().find((o) => o.id === objId);
    if (obj) {
      canvas.sendObjectBackwards(obj);
      canvas.renderAll();
    }
  };

  const handleDragStart = (e, index) => {
    e.dataTransfer.setData("text/plain", index.toString());
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDrop = (e, targetIndex) => {
    if (!canvas) return;
    const sourceIndex = parseInt(e.dataTransfer.getData("text/plain"), 10);
    if (isNaN(sourceIndex) || sourceIndex === targetIndex) return;

    const objects = canvas.getObjects();
    if (sourceIndex < 0 || sourceIndex >= objects.length) return;
    if (targetIndex < 0 || targetIndex >= objects.length) return;

    const [moved] = objects.splice(sourceIndex, 1);
    objects.splice(targetIndex, 0, moved);

    canvas.moveObjectTo(moved, targetIndex);
    canvas.renderAll();
  };

  const getThumbnail = (layer, obj) => {
    if (layer.type === "image" && obj) {
      const src = obj.getSrc && obj.getSrc();
      if (src && src.length > 0) {
        return <img src={src} alt="layer" className="w-full h-full object-cover" />;
      }
    }
    return (
      <div className="w-full h-full flex items-center justify-center text-[10px] text-gray-400 font-medium">
        {layer.type === "i-text" ? "T" : "📷"}
      </div>
    );
  };

  return (
    <aside className="bg-white rounded-2xl p-5 shadow-sm border border-purple-100 h-fit flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-bold text-lg">Layers</h2>
        <span className="text-xs text-gray-400">
          {layers.length} layer{layers.length !== 1 ? "s" : ""}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto space-y-2 pb-4">
        {layers.map((layer, index) => {
          const obj = canvas?.getObjects().find((o) => o.id === layer.id);
          const isSelected = layer.selected || layer.id === selectedLayerId;

          return (
            <div
              key={layer.id}
              draggable
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, index)}
              className={`flex items-center gap-3 p-3 rounded-xl border transition-all ${
                isSelected
                  ? "border-violet-500 bg-violet-50 shadow-sm"
                  : "border-gray-200 bg-white hover:border-gray-300"
              }`}
            >
              {/* Thumbnail */}
              <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-gray-100 overflow-hidden">
                {getThumbnail(layer, obj)}
              </div>

              {/* Name */}
              <div className="flex-1 min-w-0">
                <div
                  className={`text-sm truncate font-medium ${
                    isSelected ? "text-violet-700" : "text-gray-800"
                  }`}
                >
                  {layer.name}
                </div>
                <div className="text-[10px] text-gray-400 truncate">
                  {layer.type}
                </div>
              </div>

              {/* Controls */}
              <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleVisibility(layer.id);
                  }}
                  aria-label={layer.visible ? "Hide layer" : "Show layer"}
                  className="p-1.5 rounded-lg text-gray-500 hover:text-violet-600 hover:bg-violet-50 transition"
                >
                  {layer.visible ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M2.458 12C3.482 7.225 8.016 4.934 11.943 3.868c2.379-.645 5.125-.645 7.505 0C20.984 4.934 25.518 7.225 26.542 12c1.024 4.775-3.51 7.066-7.542 7.066-4.032 0-8.566-2.291-9.542-7.066z" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7.066-.465-1.53-.485-3.081-.118-4.502C3.25 8.261 7.36 6.14 12 6.14c4.648 0 8.758 2.119 11.667 5.825.425 1.351.425 2.866 0 4.218C20.776 18.123 18.38 20.25 13.875 18.825z" />
                    </svg>
                  )}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleLock(layer.id);
                  }}
                  aria-label={layer.locked ? "Unlock layer" : "Lock layer"}
                  className="p-1.5 rounded-lg text-gray-500 hover:text-violet-600 hover:bg-violet-50 transition"
                >
                  {layer.locked ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10 17V11a2 2 0 012-2h2a2 2 0 012 2v6a2 2 0 01-2 2H8a2 2 0 01-2-2z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 12l.01-.011L11.998 12z" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2a3 3 0 013-3h2a3 3 0 013 3v2" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M5 12a7 7 0 1114 0 7 7 0 01-14 0z" />
                    </svg>
                  )}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteLayer(layer.id);
                  }}
                  aria-label="Delete layer"
                  className="p-1.5 rounded-lg text-red-500 hover:text-red-700 hover:bg-red-50 transition"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex gap-2 mt-4">
        <button
          onClick={() => bringForward(selectedLayerId)}
          disabled={!selectedLayerId}
          className="flex-1 p-2 rounded-lg bg-violet-50 text-violet-600 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed transition"
          title="Bring Forward"
        >
          ↑
        </button>
        <button
          onClick={() => sendBackward(selectedLayerId)}
          disabled={!selectedLayerId}
          className="flex-1 p-2 rounded-lg bg-violet-50 text-violet-600 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed transition"
          title="Send Backward"
        >
          ↓
        </button>
        <button
          onClick={deselectLayer}
          className="flex-1 p-2 rounded-lg bg-gray-100 text-gray-600 text-sm font-medium transition hover:bg-gray-200"
          title="Clear Selection"
        >
          Clear
        </button>
      </div>
    </aside>
  );
}
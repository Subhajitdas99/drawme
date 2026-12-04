import { useEffect, useRef, useState, useCallback } from "react";
import {
  Canvas,
  IText,
  FabricImage,
  Rect
} from "fabric";

import {
  ArrowLeft,
  Type,
  ImagePlus,
  Trash2,
  Download,
  Shirt,
  Sparkles,
  LogOut,
  User
} from "lucide-react";

import useHistory from "../../hooks/useHistory";
import LayersPanel from "./LayersPanel";
import TypographyPanel from "./TypographyPanel";
import ProductPreview from "./ProductPreview";
import GarmentMockup from "./GarmentMockup";
import AIStudio from "../aiStudio/AIStudio";
import { AuthProvider } from "../../context/AuthContext.jsx";
import { useAuth } from "../../context/useAuth.jsx";
import AuthModal from "../auth/AuthModal";
import CreditDisplay from "../auth/CreditDisplay";

const shirtColors = [
  { name: "White", value: "#f8f8f5" },
  { name: "Black", value: "#222326" },
  { name: "Red", value: "#b92736" },
  { name: "Navy Blue", value: "#233653" },
  { name: "Grey", value: "#85888b" },
  { name: "Green", value: "#315d48" }
];

const printableRegions = {
  front: { left: 0.12, top: 0.12, width: 0.76, height: 0.74 },
  back: { left: 0.1, top: 0.1, width: 0.8, height: 0.8 }
};

const GUIDE_ID = "__printable_guide__";

function getRegionPixels(canvas, side) {
  const region = printableRegions[side];
  return {
    left: region.left * canvas.getWidth(),
    top: region.top * canvas.getHeight(),
    width: region.width * canvas.getWidth(),
    height: region.height * canvas.getHeight()
  };
}

function createPrintableGuide(regionPixels) {
  const guide = new Rect({
    left: regionPixels.left,
    top: regionPixels.top,
    width: regionPixels.width,
    height: regionPixels.height,
    fill: "transparent",
    stroke: "#8b5cf6",
    strokeWidth: 1.5,
    strokeDashArray: [6, 4],
    selectable: false,
    evented: false,
    excludeFromExport: true,
    id: GUIDE_ID
  });
  return guide;
}

function constrainObject(object, region) {
  if (object.id === GUIDE_ID) return;
  object.setCoords();
  const bounds = object.getBoundingRect(true);
  const maxWidth = region.width;
  const maxHeight = region.height;

  if (bounds.width > maxWidth || bounds.height > maxHeight) {
    const ratio = Math.min(maxWidth / bounds.width, maxHeight / bounds.height);
    object.scaleX *= ratio;
    object.scaleY *= ratio;
    object.setCoords();
  }

  const newBounds = object.getBoundingRect(true);
  let dx = 0;
  let dy = 0;
  if (newBounds.left < region.left) dx = region.left - newBounds.left;
  else if (newBounds.left + newBounds.width > region.left + region.width) dx = region.left + region.width - newBounds.left - newBounds.width;
  if (newBounds.top < region.top) dy = region.top - newBounds.top;
  else if (newBounds.top + newBounds.height > region.top + region.height) dy = region.top + region.height - newBounds.top - newBounds.height;
  object.set({ left: object.left + dx, top: object.top + dy });
  object.setCoords();
}

function DesignEditorContent() {
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const { user, wallet, isAuthenticated, logout } = useAuth();

  const canvasElement = useRef(null);
  const canvasRef = useRef(null);
  const designsRef = useRef({ front: null, back: null });

  const [canvas, setCanvas] = useState(null);
  const [side, setSide] = useState("front");
  const [shirtColor, setShirtColor] = useState("#f8f8f5");
  const [textColor, setTextColor] = useState("#7c3aed");
  const [objectCount, setObjectCount] = useState(0);
  const [previewImage, setPreviewImage] = useState("");
  const [aiStudioOpen, setAiStudioOpen] = useState(false);
  const region = printableRegions[side];

  useEffect(() => {
    if (!canvas) return;
    const updatePreview = () => setPreviewImage(canvas.toDataURL({ format: "png", multiplier: 1, filter: (obj) => obj.id !== GUIDE_ID }));
    const refreshPreview = () => requestAnimationFrame(updatePreview);
    ["object:added", "object:removed", "object:modified", "text:changed"].forEach((event) => canvas.on(event, refreshPreview));
    updatePreview();
    return () => ["object:added", "object:removed", "object:modified", "text:changed"].forEach((event) => canvas.off(event, refreshPreview));
  }, [canvas, side]);

  const history = useHistory(canvas, side);
  const { undo, redo, canUndo, canRedo, silenceOn, silenceOff } = history;

  const addText = useCallback(() => {
    if (!canvas) return;

    const text = new IText("Your Design", {
      left: 45,
      top: 115,
      fontSize: 28,
      fontWeight: "bold",
      fill: textColor,
      fontFamily: "Arial",
      editable: true,
      originX: "center",
      originY: "center"
    });

    const regionPixels = getRegionPixels(canvas, side);
    constrainObject(text, regionPixels);

    canvas.add(text);
    canvas.setActiveObject(text);
    canvas.renderAll();
  }, [canvas, textColor, side]);

  const uploadImage = useCallback(async (event) => {
    const file = event.target.files?.[0];
    if (!file || !canvas) return;

    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      alert("Please upload PNG, JPG or WEBP image.");
      event.target.value = "";
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      alert("Image size must be under 5 MB.");
      event.target.value = "";
      return;
    }

    const imageUrl = URL.createObjectURL(file);

    try {
      const image = await FabricImage.fromURL(imageUrl);

      image.scaleToWidth(
        Math.min(160, image.width || 160)
      );

      image.set({
        left: 60,
        top: 75,
        cornerColor: "#8b5cf6",
        borderColor: "#8b5cf6",
        transparentCorners: false
      });
      const regionPixels = getRegionPixels(canvas, side);
      constrainObject(image, regionPixels);

      canvas.add(image);
      canvas.setActiveObject(image);
      canvas.renderAll();
    } catch (error) {
      console.error("Image upload failed:", error);
      alert("Could not load this image.");
    } finally {
      URL.revokeObjectURL(imageUrl);
      event.target.value = "";
    }
  }, [canvas, side]);

  useEffect(() => {
    if (!canvas) return;
    const clampTransform = (event) => {
      if (event.target && event.target.id !== GUIDE_ID) {
        constrainObject(event.target, {
          left: region.left * canvas.getWidth(),
          top: region.top * canvas.getHeight(),
          width: region.width * canvas.getWidth(),
          height: region.height * canvas.getHeight()
        });
      }
    };
    ["object:moving", "object:scaling", "object:rotating", "object:modified"].forEach((name) => canvas.on(name, clampTransform));
    return () => ["object:moving", "object:scaling", "object:rotating", "object:modified"].forEach((name) => canvas.off(name, clampTransform));
  }, [canvas, region]);

  const changeTextColor = useCallback((color) => {
    setTextColor(color);
    if (!canvas) return;
    const activeObject = canvas.getActiveObject();
    if (activeObject && activeObject.type === "i-text") {
      activeObject.set("fill", color);
      canvas.renderAll();
      canvas.fire("object:modified", { target: activeObject });
    }
  }, [canvas]);

  const updateTypography = useCallback((object, properties) => {
    if (!canvas || canvas.getActiveObject() !== object || object.type !== "i-text") return;
    if (Object.hasOwn(properties, "textAlign") && object.width < object.calcTextWidth()) {
      object.set("width", object.calcTextWidth());
    }
    object.set(properties);
    if (["textAlign", "charSpacing", "lineHeight", "fontFamily", "fontSize", "fontWeight", "fontStyle", "underline"].some((key) => Object.hasOwn(properties, key))) {
      object.initDimensions();
    }
    object.setCoords();
    canvas.requestRenderAll();
    canvas.fire("object:modified", { target: object });
  }, [canvas]);

  const deleteSelected = useCallback(() => {
    if (!canvas) return;
    const activeObject = canvas.getActiveObject();
    if (!activeObject) return;

    canvas.remove(activeObject);
    canvas.discardActiveObject();
    canvas.renderAll();
  }, [canvas]);

  const changeSide = useCallback(async (nextSide) => {
    if (!canvas || nextSide === side) return;

    silenceOn();

    // Temporarily remove guide before serializing
    const guide = canvas.getObjects().find((obj) => obj.id === GUIDE_ID);
    if (guide) canvas.remove(guide);

    // Save current side without the guide
    designsRef.current[side] = canvas.toJSON();

    // Add guide back if it existed
    if (guide) canvas.add(guide);

    canvas.clear();

    // Load saved design for next side (guide excluded from saved JSON)
    const savedDesign = designsRef.current[nextSide];
    if (savedDesign) {
      await canvas.loadFromJSON(savedDesign);
    }

    // Add printable guide for the target side
    const regionPixels = getRegionPixels(canvas, nextSide);
    const existingGuides = canvas.getObjects().filter((obj) => obj.id === GUIDE_ID);
    if (existingGuides.length === 0) {
      canvas.add(createPrintableGuide(regionPixels));
    }

    canvas.discardActiveObject();
    canvas.renderAll();

    silenceOff();
    setSide(nextSide);
  }, [canvas, side, silenceOn, silenceOff]);

  const handleAddAIArtwork = useCallback(async (art) => {
    if (!canvas || !art) return;

    const imageUrl = art.url || URL.createObjectURL(art.blob);

    try {
      const image = await FabricImage.fromURL(imageUrl, { crossOrigin: "anonymous" });

      const regionPixels = getRegionPixels(canvas, art.placement || side);

      // Scale to fit within printable region while preserving aspect ratio
      const scaleX = regionPixels.width / (image.width || 1);
      const scaleY = regionPixels.height / (image.height || 1);
      const fitScale = Math.min(scaleX, scaleY, 1);

      image.set({
        scaleX: fitScale,
        scaleY: fitScale,
        cornerColor: "#8b5cf6",
        borderColor: "#8b5cf6",
        transparentCorners: false,
        id: art.id || `ai-art-${Date.now()}`,
      });

      // Center within the printable region
      image.setCoords();
      const bounds = image.getBoundingRect(true);
      image.set({
        left: regionPixels.left + (regionPixels.width - bounds.width) / 2,
        top: regionPixels.top + (regionPixels.height - bounds.height) / 2,
      });

      constrainObject(image, regionPixels);

      canvas.add(image);
      canvas.setActiveObject(image);
      canvas.renderAll();
    } catch (error) {
      console.error("AI artwork load failed:", error);
      alert("Could not add AI-generated artwork to the canvas.");
    } finally {
      if (!art.url && art.blob) {
        URL.revokeObjectURL(imageUrl);
      }
    }
  }, [canvas, side]);

  const exportDesign = useCallback(() => {
    if (!canvas) return;

    // Export only artwork; guides are excluded via filter and excludeFromExport: true
    canvas.discardActiveObject();
    canvas.renderAll();

    const image = canvas.toDataURL({
      format: "png",
      multiplier: 2,
      filter: (obj) => obj.id !== GUIDE_ID
    });

    const link = document.createElement("a");
    link.download = `drawme-${side}-design.png`;
    link.href = image;
    link.click();
  }, [canvas, side]);

  useEffect(() => {
    const newCanvas = new Canvas(canvasElement.current, {
      width: 280,
      height: 300,
      preserveObjectStacking: true,
      selection: true
    });

    canvasRef.current = newCanvas;
    setCanvas(newCanvas);

    const updateCount = () => {
      setObjectCount(
        newCanvas.getObjects().filter((obj) => obj.id !== GUIDE_ID).length
      );
    };

    newCanvas.on("object:added", updateCount);
    newCanvas.on("object:removed", updateCount);

    return () => {
      newCanvas.dispose();
      canvasRef.current = null;
      setCanvas(null);
    };
  }, []);

  // Initialize printable guide on canvas creation and side change
  useEffect(() => {
    if (!canvas) return;

    const regionPixels = getRegionPixels(canvas, side);
    const existingGuides = canvas.getObjects().filter((obj) => obj.id === GUIDE_ID);
    if (existingGuides.length === 0) {
      const guide = createPrintableGuide(regionPixels);
      canvas.add(guide);
    }
    canvas.renderAll();
  }, [canvas, side]);

  // Keyboard movement constraints
  useEffect(() => {
    if (!canvas) return;
    const handleKeyDown = (e) => {
      if (!canvas.getActiveObject()) return;
      const step = 10;
      const active = canvas.getActiveObject();
      if (active.id === GUIDE_ID) return;
      let moved = false;

      if (e.key === "ArrowLeft") {
        active.set({ left: active.left - step });
        moved = true;
      }
      if (e.key === "ArrowRight") {
        active.set({ left: active.left + step });
        moved = true;
      }
      if (e.key === "ArrowUp") {
        active.set({ top: active.top - step });
        moved = true;
      }
      if (e.key === "ArrowDown") {
        active.set({ top: active.top + step });
        moved = true;
      }
      if (moved) {
        constrainObject(active, {
          left: region.left * canvas.getWidth(),
          top: region.top * canvas.getHeight(),
          width: region.width * canvas.getWidth(),
          height: region.height * canvas.getHeight()
        });
        canvas.renderAll();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canvas, region]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey)) {
        if (e.key.toLowerCase() === "z" && e.shiftKey) {
          e.preventDefault();
          redo();
        } else if (e.key.toLowerCase() === "z") {
          e.preventDefault();
          undo();
        } else if (e.key.toLowerCase() === "y") {
          e.preventDefault();
          redo();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undo, redo]);

  return (
    <>
      <div className="min-h-screen bg-[#f7f5ff] text-slate-900">
        {/* Header */}
        <header className="h-16 bg-white border-b border-purple-100 px-5 md:px-8 flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 to-pink-500 text-white flex items-center justify-center font-black">
              D
            </span>
            <span className="text-xl font-black tracking-tight">
              DRAWME<span className="text-violet-500">.</span>
            </span>
          </a>

          <div className="hidden sm:flex items-center gap-2 text-sm text-gray-500">
            <Type size={16} className="text-violet-500" />
            Creative Studio
          </div>

          <div className="flex items-center gap-3">
            {isAuthenticated && (
              <div className="hidden sm:flex items-center gap-3 px-3 py-1.5 bg-violet-50 rounded-full text-xs font-semibold text-violet-700 border border-violet-100">
                <User size={14} className="mr-1" />
                {user?.email}
              </div>
            )}
            {isAuthenticated ? (
              <button
                onClick={() => {
                  logout();
                  setAuthModalOpen(false);
                }}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold text-violet-600 hover:bg-violet-100 transition"
              >
                <LogOut size={16} />
                Logout
              </button>
            ) : (
              <button
                onClick={() => setAuthModalOpen(true)}
                className="px-4 py-2 rounded-lg text-sm font-semibold bg-violet-600 text-white hover:bg-violet-700 transition"
              >
                Sign in
              </button>
            )}
          </div>

          <button
            onClick={exportDesign}
            className="flex items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white px-4 py-2.5 rounded-xl text-sm font-bold transition"
          >
            <Download size={17} />
            Export PNG
          </button>
        </header>

      {/* Editor Heading */}
      <div className="max-w-7xl mx-auto px-5 md:px-8 py-7">
        <a
          href="/"
          className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-violet-600"
        >
          <ArrowLeft size={16} />
          Back to Store
        </a>

        <div className="mt-5">
          <h1 className="text-3xl md:text-4xl font-black tracking-tight">
            Create Your Own T-shirt
            <span className="text-violet-600">.</span>
          </h1>
          <p className="text-gray-500 mt-2">
            Bring your imagination to life. Design it your way.
          </p>
        </div>

        {/* Workspace */}
        <div className="grid lg:grid-cols-[250px_minmax(0,1fr)_250px] gap-5 mt-8">

          {/* Left Toolbar */}
          <aside className="bg-white rounded-2xl p-5 shadow-sm border border-purple-100 h-fit">

            <h2 className="font-bold text-lg">Design Tools</h2>
            <p className="text-xs text-gray-400 mt-1 mb-5">
              Add elements to your T-shirt
            </p>

            {/* Undo / Redo buttons */}
            <div className="flex flex-wrap gap-3 mb-5">
              <button
                onClick={undo}
                disabled={!canUndo}
                title={canUndo ? "Undo (Ctrl+Z)" : "Undo"}
                className={`w-full flex items-center gap-2 p-3 rounded-xl transition-all ${canUndo ? "bg-violet-50 text-violet-600 font-semibold hover:bg-violet-100" : "bg-gray-100 text-gray-500 cursor-not-allowed opacity-40"}`}
              >
                <Type size={21} />
                Undo
              </button>

              <button
                onClick={redo}
                disabled={!canRedo}
                title={canRedo ? "Redo (Ctrl+Shift+Z / Ctrl+Y)" : "Redo"}
                className={`w-full flex items-center gap-2 p-3 rounded-xl transition-all ${canRedo ? "bg-violet-50 text-violet-600 font-semibold hover:bg-violet-100" : "bg-gray-100 text-gray-500 cursor-not-allowed opacity-40"}`}
              >
                <Download size={17} />
                Redo
              </button>
            </div>

            {/* Front/Back Toggle */}
            <div className="flex bg-gray-100 rounded-xl p-1 mb-5">
              <button
                onClick={() => changeSide("front")}
                className={`px-4 py-2 rounded-lg text-sm font-semibold ${
                  side === "front"
                    ? "bg-violet-600 text-white shadow"
                    : "text-gray-600"
                }`}
              >
                Front
              </button>
              <button
                onClick={() => changeSide("back")}
                className={`px-4 py-2 rounded-lg text-sm font-semibold ${
                  side === "back"
                    ? "bg-violet-600 text-white shadow"
                    : "text-gray-600"
                }`}
              >
                Back
              </button>
            </div>

            <button
              onClick={addText}
              className="w-full flex items-center gap-3 p-3 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-700 font-semibold transition mb-3"
            >
              <Type size={21} />
              Add Text
            </button>

            <label htmlFor="design-image-upload" className="w-full flex items-center gap-3 p-3 rounded-xl bg-pink-50 hover:bg-pink-100 text-pink-700 font-semibold transition cursor-pointer mb-3">
              <ImagePlus size={21} />
              Upload Image
              <input
                id="design-image-upload"
                name="designImage"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={uploadImage}
              />
            </label>

            <button
              onClick={() => {
                if (!isAuthenticated) {
                  setAuthModalOpen(true);
                  return;
                }
                setAiStudioOpen(!aiStudioOpen);
              }}
              className="w-full flex items-center gap-3 p-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold transition mb-3"
            >
              <Sparkles size={21} />
              AI Studio {aiStudioOpen ? "×" : ""}
            </button>

            {!isAuthenticated && (
              <div className="w-full mb-3">
                <p className="text-[10px] text-gray-500 text-center">
                  Sign in to use AI design generation (6 free credits for new accounts).
                </p>
              </div>
            )}

            {isAuthenticated && wallet && (
              <CreditDisplay wallet={wallet} />
            )}

            {aiStudioOpen && (
              <div className="w-full mb-3">
                <AIStudio
                  canvas={canvas}
                  side={side}
                  selectedObject={canvas?.getActiveObject() || null}
                  onAddArtworkToCanvas={handleAddAIArtwork}
                  isAuthenticated={isAuthenticated}
                  wallet={wallet}
                  refreshWallet={() => {
                    // Wallet refresh handled by auth context
                  }}
                  onLogin={() => setAuthModalOpen(true)}
                />
              </div>
            )}

            <button
              onClick={deleteSelected}
              className="w-full flex items-center gap-3 p-3 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 font-semibold transition"
            >
              <Trash2 size={20} />
              Delete Selected
            </button>

            <div className="border-t border-gray-100 mt-6 pt-5">
              <h3 className="font-bold text-sm mb-3">Text Color</h3>
              <div className="flex flex-wrap gap-2">
                {[
                  "#7c3aed",
                  "#ec4899",
                  "#2563eb",
                  "#16a34a",
                  "#f97316",
                  "#111827",
                  "#ffffff"
                ].map((color) => (
                  <button
                    key={color}
                    onClick={() => changeTextColor(color)}
                    aria-label={`Text color ${color}`}
                    className={`w-8 h-8 rounded-full border-2 ${
                      textColor === color
                        ? "border-violet-600 scale-110"
                        : "border-gray-200"
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
              <label htmlFor="design-text-color" className="block text-xs font-semibold mt-4 mb-2">
                Custom Color
              </label>
              <input
                id="design-text-color"
                name="textColor"
                type="color"
                value={textColor}
                onChange={(event) =>
                  changeTextColor(event.target.value)
                }
                className="w-full h-10 cursor-pointer rounded-lg"
              />
            </div>
            <TypographyPanel canvas={canvas} onChange={updateTypography} />
          </aside>

          {/* Center Canvas */}
          <main className="bg-white rounded-2xl shadow-sm border border-purple-100 p-4 md:p-7">

            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="font-bold">Design Workspace</h2>
                <p className="text-xs text-gray-400 mt-1">
                  Select and move objects on the shirt
                </p>
              </div>

              <div className="flex items-center gap-2 text-sm text-gray-500">
                <Type size={17} className="text-violet-500" />
                {objectCount} design elements
              </div>
            </div>

            {/* Layers Panel */}
            <LayersPanel canvas={canvas} side={side} />

            <div className="min-h-[470px] rounded-2xl bg-gradient-to-br from-violet-100 via-pink-50 to-blue-100 flex items-center justify-center overflow-hidden">
              <div className="relative w-[440px] max-w-full h-[440px] flex items-center justify-center">
                {/* T-shirt SVG Mockup */}
                <GarmentMockup side={side === "front" ? "front" : "back"} color={shirtColor} />

                {/* Fabric.js Design Canvas */}
                <div className="absolute top-[95px] left-1/2 -translate-x-1/2 w-[280px] h-[300px]">
                  <canvas ref={canvasElement} />
                </div>

                <div className="absolute bottom-2 bg-white/90 backdrop-blur px-4 py-2 rounded-full text-xs font-semibold text-gray-500">
                  {side.toUpperCase()} VIEW
                </div>
              </div>
            </div>

            <div className="mt-5">
              <ProductPreview
                side={side === "front" ? "Front" : "Back"}
                color={shirtColor}
                colorName={shirtColors.find(({ value }) => value === shirtColor)?.name || "Custom"}
                artwork={previewImage}
              />
            </div>

            <div className="flex items-center justify-between flex-wrap gap-3 mt-5">
              <div className="flex items-center gap-2 text-sm text-gray-500">
                <Type size={17} className="text-violet-500" />
                {objectCount} design elements
              </div>
              <p className="text-xs text-gray-400">
                Drag, resize and rotate your design
              </p>
            </div>
          </main>

          {/* Right Settings */}
          <aside className="bg-white rounded-2xl p-5 shadow-sm border border-purple-100 h-fit">

            <h2 className="font-bold text-lg">Product Settings</h2>
            <p className="text-xs text-gray-400 mt-1 mb-6">
              Customize your T-shirt
            </p>

            <div>
              <div className="flex items-center gap-2 mb-3">
                <Shirt size={18} className="text-violet-600" />
                <h3 className="font-semibold text-sm">
                  T-shirt Color
                </h3>
              </div>
              <div className="grid grid-cols-3 gap-3">
                {shirtColors.map(({ name, value }) => (
                  <button
                    key={name}
                    onClick={() => setShirtColor(value)}
                    aria-label={`T-shirt color ${name}`}
                    aria-pressed={shirtColor === value}
                    title={name}
                    className={`w-10 h-10 rounded-full border-2 ${shirtColor === value ? "border-violet-600 ring-2 ring-violet-200 scale-110" : "border-gray-200"}`}
                    style={{ backgroundColor: value }}
                  />
                ))}
              </div>
              <p className="mt-2 text-xs font-medium text-gray-500">{shirtColors.find(({ value }) => value === shirtColor)?.name}</p>
            </div>

            <div className="border-t border-gray-100 mt-7 pt-5">
              <h3 className="font-semibold text-sm mb-3">
                Product Details
              </h3>
              <div className="space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-500">Product</span>
                  <span className="font-semibold">Classic Tee</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">View</span>
                  <span className="font-semibold capitalize">
                    {side}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Elements</span>
                  <span className="font-semibold">
                    {objectCount}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-7 p-4 bg-gradient-to-br from-violet-50 to-pink-50 rounded-xl">
              <Sparkles size={21} className="text-violet-600 mb-2" />
              <p className="text-sm font-bold">Make it yours!</p>
              <p className="text-xs text-gray-500 mt-1 leading-5">
                Add your favorite text and artwork to create a unique T-shirt.
              </p>
            </div>

            <button
              onClick={exportDesign}
              className="w-full mt-6 py-3.5 bg-gradient-to-r from-violet-600 to-pink-500 text-white rounded-xl font-bold text-sm hover:opacity-90 transition flex items-center justify-center gap-2"
            >
              <Download size={18} />
              Download Design
            </button>
          </aside>

        </div>
      </div>
    </div>

    <AuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />
    </>
  );
}

export default function DesignEditor() {
  return (
    <AuthProvider>
      <DesignEditorContent />
    </AuthProvider>
  );
}
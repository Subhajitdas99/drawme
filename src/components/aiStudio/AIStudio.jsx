import { useState } from "react";
import { MessageCircle, Sparkles } from "lucide-react";
import GenerateTab from "./GenerateTab";
import ImproveTab from "./ImproveTab";

export default function AIStudio({ canvas, side, selectedObject, onAddArtworkToCanvas, isAuthenticated, wallet, onLogin }) {
  const [activeTab, setActiveTab] = useState("generate");

  return (
    <section className="bg-white rounded-2xl p-5 shadow-sm border border-purple-100 h-fit flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-bold text-lg">AI Studio</h2>
        <p className="text-xs text-gray-400">AI-assisted T-shirt design</p>
      </div>

      {!isAuthenticated && (
        <div className="bg-amber-50 rounded-lg p-3 border border-amber-100 mb-4">
          <p className="text-xs text-amber-800">
            Sign in to generate AI artwork. New accounts get 6 free credits.
          </p>
        </div>
      )}

      <div className="flex bg-gray-100 rounded-xl p-1 mb-5">
        <button
          onClick={() => setActiveTab("generate")}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            activeTab === "generate"
              ? "bg-violet-600 text-white shadow"
              : "text-gray-600 hover:bg-gray-200"
          }`}
        >
          <Sparkles size={16} className="mr-1" />
          Generate
        </button>
        <button
          onClick={() => setActiveTab("improve")}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            activeTab === "improve"
              ? "bg-violet-600 text-white shadow"
              : "text-gray-600 hover:bg-gray-200"
          }`}
        >
          <MessageCircle size={16} className="mr-1" />
          Improve
        </button>
      </div>

      {activeTab === "generate" ? (
        <GenerateTab
          onAddArtworkToCanvas={onAddArtworkToCanvas}
          isAuthenticated={isAuthenticated}
          wallet={wallet}
          onLogin={onLogin}
        />
      ) : (
        <ImproveTab canvas={canvas} side={side} selectedObject={selectedObject} />
      )}
    </section>
  );
}

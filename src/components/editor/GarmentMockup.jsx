const shadeColors = {
  "#f8f8f5": { shade: "#cbd5e1", highlight: "#ffffff" },
  "#222326": { shade: "#0f1115", highlight: "#374151" },
  "#b92736": { shade: "#7a1a26", highlight: "#ff4d5d" },
  "#233653": { shade: "#142036", highlight: "#3d5a8a" },
  "#85888b": { shade: "#5b6063", highlight: "#bdc3c7" },
  "#315d48": { shade: "#1d3a2e", highlight: "#5a9f7f" },
};

const PRINTABLE_REGIONS = {
  front: { left: 0.12, top: 0.12, width: 0.76, height: 0.74 },
  back: { left: 0.1, top: 0.1, width: 0.8, height: 0.8 },
};

let garmentIdCounter = 0;

export default function GarmentMockup({ side = "front", color = "#f8f8f5", artwork, className }) {
  const region = PRINTABLE_REGIONS[side];
  const derived = shadeColors[color] ?? shadeColors["#f8f8f5"];
  const instanceId = `garment-${garmentIdCounter++}`;
  const shadeId = `shirt-shade-${instanceId}`;
  const sleeveId = `sleeve-shade-${instanceId}`;
  const baseId = `shirt-base-${instanceId}`;
  const clipId = `tee-shape-${instanceId}`;

  return (
    <div className="relative inset-0 h-full w-full" aria-hidden="true">
      <svg
        viewBox="0 0 440 440"
        className={`absolute inset-0 h-full w-full drop-shadow-xl ${className ?? ""}`}
        role="img"
        aria-label={`${side} view of a ${color} T-shirt`}
      >
        <defs>
        <linearGradient id={shadeId} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity=".18" />
          <stop offset=".18" stopColor="#fff" stopOpacity=".14" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".025" />
          <stop offset=".82" stopColor="#000" stopOpacity=".1" />
          <stop offset="1" stopColor="#000" stopOpacity=".2" />
        </linearGradient>
        <linearGradient id={sleeveId} x1="0" x2="1">
          <stop stopColor="#000" stopOpacity=".12" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".08" />
          <stop offset="1" stopColor="#000" stopOpacity=".14" />
        </linearGradient>
        <linearGradient id={baseId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} />
          <stop offset="1" stopColor={derived.shade} />
        </linearGradient>
        <clipPath id={clipId}>
          <path d={side === "front" ? frontSilhouette : backSilhouette} />
        </clipPath>
        </defs>

        {/* Shirt base body */}
        <path
          d={side === "front" ? frontSilhouette : backSilhouette}
          fill={`url(#${baseId})`}
          stroke="rgba(30,41,59,.22)"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />

        <rect x="70" y="45" width="300" height="350" fill={`url(#${shadeId})`} clipPath={`url(#${clipId})`} />

        {/* Sleeve shading */}
        <path d={`M80 127 115 190l35-24v224M360 127l-35 63-35-24v224`} fill={`url(#${sleeveId})`} opacity=".65" />

        {/* Neckline / collar outline */}
        <path d={side === "front" ? frontNeck : backNeck} fill="none" stroke="rgba(15,23,42,.3)" strokeWidth="2.5" />

        {/* Sleeve seams */}
        <path d={side === "front" ? frontSleeveSeams : backSleeveSeams} fill="none" stroke="rgba(15,23,42,.18)" strokeWidth="1.2" />

        {/* Shoulder stitching */}
        <path d={side === "front" ? frontShoulder : backShoulder} fill="none" stroke="rgba(15,23,42,.22)" strokeWidth="1.4" strokeDasharray="2 2" />

        {/* Fabric folds */}
        <path d={side === "front" ? frontFolds : backFolds} fill="none" stroke="rgba(15,23,42,.12)" strokeWidth="1" />

        {/* Highlights */}
        <path d={side === "front" ? frontHighlights : backHighlights} fill="none" stroke="rgba(255,255,255,.16)" strokeWidth="1.5" />

        {/* Shadows */}
        <path d={side === "front" ? frontShadows : backShadows} fill="none" stroke="rgba(0,0,0,.1)" strokeWidth="1" />
      </svg>

      {/* Artwork overlay positioned via normalized printable region (never includes printable guide) */}
      {artwork && (
        <div
          className="pointer-events-none absolute"
          style={{
            left: `${region.left * 100}%`,
            top: `${region.top * 100}%`,
            width: `${region.width * 100}%`,
            height: `${region.height * 100}%`,
            overflow: "hidden",
            boxSizing: "border-box",
          }}
        >
          <img src={artwork} alt="Current design artwork" className="h-full w-full object-contain" />
        </div>
      )}
    </div>
  );
}

// --- Silhouettes ---
const frontSilhouette = `M145 65 185 48q35 47 70 0l40 17 70 60-40 65-35-24v224H150V166l-35 24-40-65z`;
const backSilhouette = `M145 65 185 48q35 47 70 0l40 17 70 60-40 65-35-24v224H150V166l-35 24-40-65z`;

// --- Necklines ---
const frontNeck = `M185 48q35 58 70 0M198 62q22 32 44 0`;
const backNeck = `M185 48q35 58 70 0M199 68h42v9h-42z`;

// --- Sleeve seams ---
const frontSleeveSeams = `M80 127 115 190l35-24v224M360 127l-35 63-35-24v224`;
const backSleeveSeams = `M82 132l34 53m242-53-34 53`;

// --- Shoulder stitching ---
const frontShoulder = `M150 166v224m140-224v224M158 380h124`;
const backShoulder = `M150 166v224m140-224v224M158 380h124`;

// --- Fabric folds ---
const frontFolds = `M92 139l28 46m228-46-28 46`;
const backFolds = `M82 132l34 53m242-53-34 53`;

// --- Highlights ---
const frontHighlights = `M164 171v208m112-208v208M162 173h116`;
const backHighlights = `M164 171v208m112-208v208M162 173h116`;

// --- Shadows ---
const frontShadows = `M150 166v224m140-224v224`;
const backShadows = `M150 166v224m140-224v224`;

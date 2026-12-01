const { generateImage, getSuggestions, normalizeError } = require("./pollinationsAdapter");
const { DEFAULT_MODEL } = require("./pollinationsAdapter");

const MAX_PROMPT_LENGTH = 1000;
const VALID_STYLES = new Set(["Typography", "Minimal", "Streetwear", "Cartoon", "Vintage", "Abstract", "Artistic"]);
const VALID_PLACEMENTS = new Set(["front", "back"]);

async function handleGenerate({ prompt, style, placement, seed }) {
  if (!prompt || typeof prompt !== "string" || prompt.trim().length === 0) {
    throw normalizeError(400, "Prompt is required.");
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw normalizeError(400, `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer.`);
  }
  if (style && !VALID_STYLES.has(style)) {
    throw normalizeError(400, `Invalid style. Supported: ${[...VALID_STYLES].join(", ")}.`);
  }
  if (placement && !VALID_PLACEMENTS.has(placement)) {
    throw normalizeError(400, "Placement must be 'front' or 'back'.");
  }

  const enhancedPrompt = style ? `${prompt}, ${style.toLowerCase()} t-shirt design, centered, flat, suitable for apparel print` : prompt;

  return generateImage(enhancedPrompt, {
    width: 512,
    height: 512,
    seed,
    model: DEFAULT_MODEL,
  });
}

async function handleSuggestions({ instruction, objectType, dimensions, side }) {
  if (!instruction || typeof instruction !== "string" || instruction.trim().length === 0) {
    throw normalizeError(400, "Improvement instruction is required.");
  }
  if (instruction.length > MAX_PROMPT_LENGTH) {
    throw normalizeError(400, `Instruction must be ${MAX_PROMPT_LENGTH} characters or fewer.`);
  }

  const contextBits = [];
  if (objectType) contextBits.push(`selected object type: ${objectType}`);
  if (dimensions) contextBits.push(`canvas dimensions: ${dimensions.width}x${dimensions.height} px`);
  if (side) contextBits.push(`shirt side: ${side}`);
  const context = contextBits.length > 0 ? ` (${contextBits.join("; ")})` : "";

  const question = `A customer wants to improve a T-shirt design with this request: "${instruction.trim()}".${context} Provide brief, practical design suggestions. For each suggestion, include a category, a short reason, and a suggested action. Keep it concise and actionable.`;

  return getSuggestions(question);
}

module.exports = { handleGenerate, handleSuggestions };

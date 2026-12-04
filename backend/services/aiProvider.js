const { generateImage, getSuggestions, normalizeError } = require("./pollinationsAdapter");
const { DEFAULT_MODEL } = require("./pollinationsAdapter");

const MAX_PROMPT_LENGTH = 1000;
const VALID_STYLES = new Set(["Typography", "Minimal", "Streetwear", "Cartoon", "Vintage", "Abstract", "Artistic"]);
const VALID_PLACEMENTS = new Set(["front", "back"]);

function validateGenerateInput(input) {
  if (!input || typeof input !== "object") {
    throw normalizeError(400, "Invalid request body.");
  }

  const { prompt, style, placement, seed, idempotencyKey } = input;

  if (idempotencyKey !== undefined && (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0)) {
    throw normalizeError(400, "Idempotency key must be a non-empty string.");
  }

  if (prompt === undefined || prompt === null) {
    throw normalizeError(400, "Prompt is required.");
  }
  if (typeof prompt !== "string") {
    throw normalizeError(400, "Prompt must be a string.");
  }
  const trimmedPrompt = prompt.trim();
  if (trimmedPrompt.length === 0) {
    throw normalizeError(400, "Prompt cannot be empty.");
  }
  if (trimmedPrompt.length > MAX_PROMPT_LENGTH) {
    throw normalizeError(400, `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer.`);
  }

  if (style !== undefined && style !== null) {
    if (typeof style !== "string") {
      throw normalizeError(400, "Style must be a string.");
    }
    if (!VALID_STYLES.has(style)) {
      throw normalizeError(400, `Invalid style. Supported: ${[...VALID_STYLES].join(", ")}.`);
    }
  }

  if (placement !== undefined && placement !== null) {
    if (typeof placement !== "string") {
      throw normalizeError(400, "Placement must be a string.");
    }
    if (!VALID_PLACEMENTS.has(placement)) {
      throw normalizeError(400, "Placement must be 'front' or 'back'.");
    }
  }

  if (seed !== undefined && seed !== null) {
    const seedNum = Number(seed);
    if (!Number.isInteger(seedNum) || seedNum < 0 || seedNum > 2147483647) {
      throw normalizeError(400, "Seed must be a non-negative integer within 32-bit range.");
    }
  }

  return { trimmedPrompt, style, placement, seed };
}

async function handleGenerate({ prompt, style, placement, seed }) {
  const validated = validateGenerateInput({ prompt, style, placement, seed });

  const enhancedPrompt = validated.style
    ? `${validated.trimmedPrompt}, ${validated.style.toLowerCase()} t-shirt design, centered, flat, suitable for apparel print`
    : validated.trimmedPrompt;

  return generateImage(enhancedPrompt, {
    width: 512,
    height: 512,
    seed: validated.seed,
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

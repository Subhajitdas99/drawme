// AIProvider interface definition.
// Providers must implement generateImage and getSuggestions.
// Capability flags tell the UI what features are available.

export class AIProviderError extends Error {
  constructor(message, { status, retryAfter } = {}) {
    super(message);
    this.name = "AIProviderError";
    this.status = status || 500;
    this.retryAfter = retryAfter || null;
  }
}

export const AIProviderInterface = {
  generateImage: () => {
    throw new AIProviderError("generateImage not implemented", { status: 501 });
  },
  getSuggestions: () => {
    throw new AIProviderError("getSuggestions not implemented", { status: 501 });
  },
  supportsTextToImage: () => false,
  supportsImageToImage: () => false,
};

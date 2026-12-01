# Drawme AI Backend

Small Express proxy for Pollinations.ai AI Studio integration.

## Setup

```bash
cd backend
cp .env.example .env
npm install
npm start
```

## Scripts

- `npm start` — start the Express server
- `npm run dev` — start with nodemon (if installed)

## Endpoints

- `POST /api/ai/generate` — text-to-image generation (proxy to Pollinations)
- `POST /api/ai/suggestions` — design improvement suggestions (proxy to Pollinations text API)
- `GET /api/ai/health` — health check

## Environment

| Variable | Default | Description |
|----------|---------|-------------|
| PORT | 3001 | Backend server port |
| POLLINATIONS_IMAGE_BASE | https://image.pollinations.ai | Image API base |
| POLLINATIONS_TEXT_BASE | https://text.pollinations.ai | Text API base |

## Notes

- Uses Pollinations anonymous tier — no API key required.
- IP-based rate limits apply (~1 image per 40–45s).
- No secrets stored in frontend.
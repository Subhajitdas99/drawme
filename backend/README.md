# Drawme AI Backend

Express backend for Drawme AI Studio with Freemium MVP features:
email/password authentication, persistent credit wallet, and secure AI image-generation credit handling.

## Setup

```bash
cd backend
cp .env.example .env
# Edit .env with your configuration (especially JWT_SECRET and POLLINATIONS_API_KEY)
npm install
npm start
```

## Scripts

- `npm start` — start the Express server
- `npm run dev` — start with nodemon (if installed)
- `npm test` — run backend tests (from project root)

## Endpoints

### Authentication
| Method | Endpoint | Description | Auth | CSRF | Rate Limit |
|--------|----------|-------------|------|------|------------|
| POST | `/api/auth/register` | Register new user (grants 6 welcome credits) | No | No | Yes |
| POST | `/api/auth/login` | Login with email + password | No | No | Yes |
| POST | `/api/auth/logout` | Logout (clears session cookie) | Yes | Yes | Yes |
| GET | `/api/auth/me` | Get current user profile | Yes | No | Yes |

### Credits
| Method | Endpoint | Description | Auth | CSRF | Rate Limit |
|--------|----------|-------------|------|------|------------|
| GET | `/api/credits/me` | Get credit wallet (grants current month allowance idempotently) | Yes | Yes | Yes |
| GET | `/api/credits/ledger` | Get paginated credit ledger entries | Yes | Yes | Yes |

### AI
| Method | Endpoint | Description | Auth | CSRF | Rate Limit |
|--------|----------|-------------|------|------|------------|
| POST | `/api/ai/generate` | Text-to-image generation (costs 1 credit) | Yes | Yes | Yes |
| POST | `/api/ai/suggestions` | Design improvement suggestions (free) | Yes | Yes | Yes |
| GET | `/api/ai/health` | Health check (no secrets disclosed) | No | No | Yes |

### System
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Backend health check |

## Environment

| Variable | Default | Description |
|----------|---------|-------------|
| PORT | 3001 | Backend server port |
| DATABASE_PATH | `./drawme.db` | SQLite database file path (use `:memory:` for testing) |
| NODE_ENV | `development` | Environment mode (`test` enables mock provider) |
| JWT_SECRET | (random) | Secret for signing session JWTs — **change in production** |
| POLLINATIONS_IMAGE_BASE | https://gen.pollinations.ai | Image API base URL |
| POLLINATIONS_TEXT_BASE | https://text.pollinations.ai | Text API base URL |
| POLLINATIONS_API_KEY | (empty) | Pollinations API key — **required for real AI generation** |

## Security

- Passwords hashed with bcrypt (12 salt rounds)
- Session via HttpOnly, SameSite cookies (Secure in production)
- CSRF protection via double-submit cookie (XSRF-TOKEN)
- Rate limiting on auth and AI endpoints
- No secrets in frontend code or logs
- CORS restricted to configured frontend origin

## Database

SQLite (via `better-sqlite3`) with WAL mode. Schema is auto-created on startup:

- `users` — accounts with email, password_hash, status
- `credit_wallets` — per-user monthly + signup bonus balances
- `credit_ledger` — append-only transaction log (idempotency-keyed)
- `ai_generations` — generation records with idempotency and status tracking
- `monthly_grants` — ensures one monthly allowance per user per calendar month

## Credit Rules (Freemium MVP)

- New users receive 3 signup bonus credits + 3 monthly credits = 6 available
- Each calendar month (Asia/Kolkata timezone), 3 monthly credits are granted idempotently
- Monthly credits do not roll over; consumed before signup bonus credits
- 1 successful AI image generation costs exactly 1 credit
- Failed generations refund the reserved credit
- Duplicate idempotency keys never double-charge
- Improve suggestions do not consume credits
- Payments are out of scope for this MVP

## Pollinations Provider Status

**UNVERIFIED** — Real Pollinations API key has not been confirmed valid.
- Backend tests use a mock provider (activated when `NODE_ENV=test` and `POLLINATIONS_API_KEY=test-key`)
- Set `POLLINATIONS_API_KEY` in `backend/.env` for real provider access
- Missing key produces a clear configuration error, not a silent failure
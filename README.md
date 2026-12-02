# Drawme — Freemium MVP

Drawme is a T-shirt design studio with Fabric.js editor and AI Studio integration. The Freemium MVP adds email/password authentication, a persistent credit wallet, free monthly quota, and secure AI image-generation credit handling.

## Features

### Editor (Preserved)
- Fabric.js design editor with Front/Back design independence
- Separate undo/redo history per side
- Layers panel and object manipulation
- Typography controls (font, size, color, alignment, spacing, shadow, stroke)
- Image upload and artwork editing
- PNG export (2x multiplier)
- Product preview and garment mockup

### AI Studio (Preserved + Freemium)
- **Generate tab**: Text-to-image generation (1 credit per generation)
- **Improve tab**: Design suggestions (free, no credit cost)
- **Gallery**: Generated artwork that can be added to the canvas
- Credit balance display (monthly + signup bonus)

### Freemium (New)
- Email/password authentication (bcrypt, JWT, HttpOnly cookies, CSRF)
- New accounts: 3 signup bonus + 3 monthly credits = 6 available
- Monthly allowance: 3 credits per calendar month (Asia/Kolkata timezone), non-rollover
- Credit ledger with full transaction history
- Idempotent generation requests (no double-charging)
- Failed generation refunds
- Guest access to manual editor (no login required)

## Project Structure

```
drawme/
├── backend/              # Express backend (CommonJS)
│   ├── server.js         # App entry point (exports app for testing)
│   ├── db/
│   │   ├── init.js       # SQLite initialization (singleton pattern)
│   │   └── schema.sql    # Database schema
│   ├── routes/
│   │   ├── authRoutes.js # Register, login, logout, me
│   │   ├── creditRoutes.js # Wallet, ledger
│   │   └── aiRoutes.js   # Generate, suggestions, health
│   ├── services/
│   │   ├── authService.js   # Auth: bcrypt, JWT, cookies, CSRF
│   │   ├── creditService.js # Wallet, ledger, reserve/consume/refund
│   │   ├── aiProvider.js    # AI request validation & handling
│   │   └── pollinationsAdapter.js # Pollinations API adapter (test mode)
│   └── tests/
│       └── freemium.test.js  # 19 backend tests (mock provider)
├── src/                  # Frontend (React + Vite)
│   ├── App.jsx           # Entry component
│   ├── context/          # AuthContext (user, wallet, register, login, logout)
│   ├── services/         # HTTP clients (authClient, aiClient)
│   ├── components/
│   │   ├── editor/       # DesignEditor, Fabric.js canvas, layers, typography
│   │   ├── auth/         # AuthModal, LoginForm, SignupForm, CreditDisplay
│   │   └── aiStudio/     # AIStudio, GenerateTab, ImproveTab, AIArtworkGallery
│   └── hooks/            # useHistory (undo/redo)
├── dist/                 # Vite build output
├── package.json          # Root scripts & dependencies
├── vitest.config.js      # Test configuration
└── eslint.config.js      # Lint configuration
```

## Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Start Vite dev server (port 5173) |
| `npm run server` | Start Express backend (port 3001) |
| `npm run dev:all` | Start backend + frontend together |
| `npm run build` | Build frontend for production |
| `npm run preview` | Preview production build |
| `npm run lint` | Run ESLint |
| `npm run test` | Run backend tests (vitest) |

## Development

```bash
# Install dependencies
npm install

# Backend setup
cd backend
cp .env.example .env
# Edit .env: set JWT_SECRET and optionally POLLINATIONS_API_KEY
cd ..

# Start both servers
npm run dev:all

# Run tests
npm run test

# Run lint
npm run lint

# Build
npm run build
```

## Environment Variables

See `backend/.env.example` for the full list. Key variables:

- `JWT_SECRET` — Required for session signing (change in production)
- `DATABASE_PATH` — SQLite database path (default: `./drawme.db`)
- `POLLINATIONS_API_KEY` — Required for real AI generation (not confirmed valid)
- `NODE_ENV` — Set to `test` to enable mock provider in tests

## Pollinations Provider Status

**UNVERIFIED** — Real Pollinations API key has not been confirmed valid.
- Backend tests use a mock provider
- Set `POLLINATIONS_API_KEY` in `backend/.env` for real provider access
- Missing key produces a clear configuration error

## API Endpoints

### Authentication
- `POST /api/auth/register` — Register (grants 6 welcome credits)
- `POST /api/auth/login` — Login
- `POST /api/auth/logout` — Logout
- `GET /api/auth/me` — Current user

### Credits
- `GET /api/credits/me` — Wallet (grants current month idempotently)
- `GET /api/credits/ledger` — Transaction history

### AI
- `POST /api/ai/generate` — Image generation (1 credit)
- `POST /api/ai/suggestions` — Design suggestions (free)
- `GET /api/ai/health` — Health check

### System
- `GET /api/health` — Backend health
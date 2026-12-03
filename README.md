# CSE Analyst

Full-stack quantitative and fundamental research application for the Colombo Stock Exchange (CSE), built with React, TypeScript, Tailwind CSS, Recharts, Express, and a local SQLite database (`better-sqlite3`).

## Environment Variables

Configure variables in `.env` (see `.env.example`):

- `GEMINI_API_KEY`: Google Gemini API key (`gemini-2.5-flash`) used strictly for financial statement image extraction, announcement event classification, and read-only plain-language summaries of already-computed scores.
- `APP_URL`: Optional application URL.

No external database server or paid service is required. All data persists locally in `data/cse-analyst.db`.

## Running Locally

```bash
npm install
npm run dev
```

The server listens on `http://localhost:3000`.

## SQLite Storage & Operations

The SQLite database uses WAL mode, `foreign_keys = ON`, `synchronous = NORMAL`, and versioned `PRAGMA user_version` migrations in `server/db/migrations.ts`.

Database CLI commands:

- `npm run db:stats` — Print database file size and row counts for every table.
- `npm run db:backup` — Checkpoint WAL and save a timestamped snapshot under `data/backups/` (keeps the latest 10 backups).
- `npm run db:reset` — Remove the local SQLite database and re-run migrations from scratch.
- `npm run migrate:legacy -- [path/to/export.json]` — One-time import from legacy `.data/store.json` or exported JSON records without requiring MongoDB.

## Nightly Sync & Scoring Schedule

When running via `npm run dev` or `npm start`, `server.ts` schedules a `node-cron` job (`30 20 * * 1-5`, `Asia/Colombo` timezone) that:

1. Syncs daily OHLCV bars and ASPI index closes from CSE endpoints using throttled requests (`p-limit`) and response caching.
2. Recomputes sector median valuation and profitability benchmarks from verified reports.
3. Recomputes deterministic BUY / HOLD / SELL scores for synced companies.
4. Creates a SQLite backup and runs `PRAGMA optimize`.

You can also trigger sync and scoring manually from the **Recommendations** page or via `POST /api/screener/sync-scores`.

## How Pillar Weights Work

Each stock is scored deterministically from `0` to `100` across five pillars (editable on the **Methodology** page):

- **Valuation (default 30%)**: P/E vs sector median and own history, P/B vs sector median, Graham Number margin of safety, earnings yield spread over the T-bill risk-free rate, and dividend yield.
- **Quality (default 30%)**: Piotroski F-Score, ROE, net margin, debt/equity, interest coverage, cash flow accrual quality, and Altman Z'' (with dedicated ROE, ROA, P/B, equity/assets, and cost-to-income metrics for Banks and Diversified Financials).
- **Growth (default 15%)**: YoY revenue/EPS growth, 3-year CAGRs, and quarterly YoY net profit trend.
- **Momentum / Technical (default 15%)**: Price vs SMA50 & SMA200, RSI(14), MACD histogram, 52-week range position, volume trend, and relative strength vs ASPI.
- **Liquidity & Risk (default 10%)**: Average daily turnover, 90-day trading frequency, annualized volatility, and 1-year max drawdown.

If a pillar has no computable metrics, its weight is re-normalized proportionally across the available pillars and the confidence level is reduced. Fewer than 2 computable pillars outputs `Insufficient data`. Negative equity, Altman distress (`Z'' < 1.1`), Piotroski `<= 2`, or a going-concern flag caps the rating at `Hold` or lower; illiquid stocks cap at `Buy`.

## Running Tests

```bash
npm test
```

Vitest executes unit tests covering SQLite migrations, repository constraints, transaction rollbacks, every quantitative formula, sector profiles, rating overrides, and technical backtesting (`tests/repositories.test.ts` and `tests/scoring.test.ts`).

> **Disclaimer**: Educational research tool for personal use only, not licensed investment advice. CSE data is delayed and sourced from unofficial endpoints; verify all figures with official CSE disclosures and company filings.

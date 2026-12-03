import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cron from 'node-cron';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { ZodError } from 'zod';
import { closeDb, getDb } from './server/db/connection.js';
import { resetStaleRunningJobs } from './server/db/ingestion.js';
import backtestRouter from './server/routes/backtest.js';
import financialsRouter from './server/routes/financials.js';
import ingestionRouter from './server/routes/ingestion.js';
import portfolioRouter from './server/routes/portfolio.js';
import proxyRouter from './server/routes/proxy.js';
import screenerRouter from './server/routes/screener.js';
import settingsRouter from './server/routes/settings.js';
import signalsRouter from './server/routes/signals.js';
import { recomputeSectorBenchmarks } from './server/services/benchmarks.js';
import { syncDailyPricesForAllCompanies } from './server/services/cseClient.js';
import { backupDatabase, optimizeDatabase } from './server/services/dbOps.js';
import { recomputeAllScores } from './server/services/recompute.js';
import { repairOrphanSymbols } from './server/services/symbols.js';

async function startServer() {
  getDb();
  repairOrphanSymbols();
  resetStaleRunningJobs();

  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '5mb' }));

  app.use('/api/proxy', proxyRouter);
  app.use('/api', financialsRouter);
  app.use('/api/ingestion', ingestionRouter);
  app.use('/api/signals', signalsRouter);
  app.use('/api/screener', screenerRouter);
  app.use('/api/portfolio', portfolioRouter);
  app.use('/api/backtest', backtestRouter);
  app.use('/api/settings', settingsRouter);

  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'Validation failed', details: err.issues });
      return;
    }
    const status = typeof err?.status === 'number' ? err.status : 500;
    res.status(status).json({ error: err?.message || 'Internal server error' });
  });

  const nightlyTask = cron.schedule(
    '30 20 * * 1-5',
    async () => {
      try {
        await syncDailyPricesForAllCompanies();
        await recomputeSectorBenchmarks();
        await recomputeAllScores();
        backupDatabase();
        optimizeDatabase();
      } catch (err) {
        console.warn('Nightly sync task encountered an issue:', err);
      }
    },
    { timezone: 'Asia/Colombo' }
  );

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  const shutdown = () => {
    nightlyTask.stop();
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer();

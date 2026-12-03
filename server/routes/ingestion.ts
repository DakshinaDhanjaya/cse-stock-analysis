import { Router } from 'express';
import { z } from 'zod';
import {
  getIngestionStatus,
  pauseIngestion,
  resumeIngestion,
  retryFailedAndResume,
  startIngestion,
} from '../services/ingestionQueue.js';

const router = Router();

const startSchema = z.object({
  limitCompanies: z.number().int().min(1).max(500).optional(),
});

router.get('/status', async (_req, res, next) => {
  try {
    const status = await getIngestionStatus();
    res.json(status);
  } catch (err) {
    next(err);
  }
});

router.post('/start', async (req, res, next) => {
  try {
    const parsed = startSchema.parse(req.body || {});
    const result = await startIngestion({
      limitCompanies: parsed.limitCompanies,
      background: true,
    });
    const status = await getIngestionStatus();
    res.json({ success: true, ...result, status });
  } catch (err) {
    next(err);
  }
});

router.post('/pause', async (_req, res, next) => {
  try {
    pauseIngestion();
    const status = await getIngestionStatus();
    res.json({ success: true, status });
  } catch (err) {
    next(err);
  }
});

router.post('/resume', async (_req, res, next) => {
  try {
    resumeIngestion({ background: true });
    const status = await getIngestionStatus();
    res.json({ success: true, status });
  } catch (err) {
    next(err);
  }
});

router.post('/retry-failed', async (_req, res, next) => {
  try {
    const retried = retryFailedAndResume({ background: true });
    const status = await getIngestionStatus();
    res.json({ success: true, retried, status });
  } catch (err) {
    next(err);
  }
});

export default router;

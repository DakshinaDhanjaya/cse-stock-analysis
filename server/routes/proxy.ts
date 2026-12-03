import { Router } from 'express';
import {
  getAllSectors,
  getAspiData,
  getCompanyChartData,
  getCompanyInfoSummary,
  getDailyMarketSummary,
  getFinancialAnnouncementsRaw,
  getSnpData,
  getTodaySharePrice,
  getTradeSummary,
} from '../services/cseClient.js';

const router = Router();

router.get('/dailyMarketSummery', async (req, res) => {
  try {
    const data = await getDailyMarketSummary();
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

router.get('/allSectors', async (req, res) => {
  try {
    const data = await getAllSectors();
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

router.get('/tradeSummary', async (req, res) => {
  try {
    const data = await getTradeSummary();
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

router.get('/todaySharePrice', async (req, res) => {
  try {
    const data = await getTodaySharePrice();
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

router.get('/aspiData', async (req, res) => {
  try {
    const data = await getAspiData();
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

router.get('/snpData', async (req, res) => {
  try {
    const data = await getSnpData();
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

router.post('/companyInfoSummery', async (req, res) => {
  try {
    const data = await getCompanyInfoSummary(String(req.body.symbol || ''));
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

router.post('/companyChartDataByStock', async (req, res) => {
  try {
    const data = await getCompanyChartData(String(req.body.symbol || ''));
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

router.post('/getFinancialAnnouncement', async (req, res) => {
  try {
    const data = await getFinancialAnnouncementsRaw(String(req.body.symbol || ''));
    res.json(data);
  } catch (err: any) {
    res.status(502).json({ error: 'Failed to fetch from CSE API', details: err.message });
  }
});

export default router;

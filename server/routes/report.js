// POST /api/report/pdf  { report, sig }  ->  the player's PDF (real text).
// The report and its signature come from the server (socket event "report"), so only genuine results become PDFs.
// The phone keeps both, so the download still works after the admin closed the session.
const express = require('express');
const { createLimiter } = require('../ratelimit');
const { clientIp } = require('../network');
const { verify } = require('../report/sign');
const { buildPdf, fileName } = require('../report/pdf');

function createReportRouter({ branding, logError }) {
  const router = express.Router();
  const limiter = createLimiter({ max: 15, windowMs: 60_000 });
  router.use(express.json({ limit: '1mb' }));

  router.post('/pdf', async (req, res) => {
    const verdict = limiter.hit(clientIp(req));
    if (!verdict.ok) {
      res.set('Retry-After', String(Math.ceil(verdict.retryAfterMs / 1000)));
      return res.status(429).json({ error: 'Too many requests. Try again in a moment.', code: 'rate_limited' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!verify(body.report, body.sig)) return res.status(400).json({ error: 'This report is not valid.', code: 'invalid_report' });
    try {
      const b = branding.get().branding;
      const pdf = await buildPdf(body.report, { appName: b.appName, logo: b.logo, accent: b.colors && b.colors.light && b.colors.light.accent });
      const name = fileName(body.report);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'no-store',
        'Content-Length': String(pdf.length),
      });
      res.send(pdf);
    } catch (err) {
      logError(err, 'report-pdf');
      res.status(500).json({ error: 'The PDF could not be created.', code: 'pdf_failed' });
    }
  });

  return router;
}

module.exports = { createReportRouter };

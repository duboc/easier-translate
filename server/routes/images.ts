import { Router, Request, Response } from 'express';
import { streamToResponse } from '../services/storage';
import { log } from '../utils/logger';

const router = Router();

const SAFE_CAPTURE_PATH = /^captures\/[0-9a-f-]+\.jpg$/i;

// GET /api/images/* - proxy-stream a capture from GCS (no signed URLs).
router.get('/*', async (req: Request, res: Response) => {
  const objectPath = (req.params as any)[0] as string;

  if (!objectPath || !SAFE_CAPTURE_PATH.test(objectPath)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  try {
    await streamToResponse(objectPath, res);
  } catch (err: any) {
    if (err.message === 'File not found') {
      res.status(404).json({ error: 'Not found' });
    } else {
      log.error('images', `stream failed: ${err.message}`);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to stream image' });
      }
    }
  }
});

export default router;

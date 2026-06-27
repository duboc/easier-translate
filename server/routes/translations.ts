import { Router, Request, Response } from 'express';
import { getFirestore } from '../services/firestore';
import { log } from '../utils/logger';

const router = Router();

function toMillis(ts: any): number | null {
  return typeof ts?.toMillis === 'function' ? ts.toMillis() : null;
}

// GET /api/translations?limit=50 — recent records, newest first
router.get('/', async (req: Request, res: Response) => {
  try {
    const limit = Math.min(parseInt(String(req.query.limit || '50'), 10) || 50, 100);
    const snap = await getFirestore()
      .collection('translations')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();

    const translations = snap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        result: data.result,
        imageUrl: `/api/images/${data.imagePath}`,
        createdAt: toMillis(data.createdAt),
      };
    });

    res.json({ translations });
  } catch (err: any) {
    log.error('translations', `list failed: ${err.message}`);
    res.status(502).json({ error: 'Failed to load translations' });
  }
});

// GET /api/translations/:id — single record (reload-from-Firestore path)
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const doc = await getFirestore().collection('translations').doc(String(req.params.id)).get();
    if (!doc.exists) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const data = doc.data()!;
    res.json({
      id: doc.id,
      result: data.result,
      imageUrl: `/api/images/${data.imagePath}`,
      createdAt: toMillis(data.createdAt),
    });
  } catch (err: any) {
    log.error('translations', `get failed: ${err.message}`);
    res.status(502).json({ error: 'Failed to load translation' });
  }
});

export default router;

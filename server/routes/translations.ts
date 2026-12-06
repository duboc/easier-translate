import { Router, Request, Response } from 'express';
import { getFirestore } from '../services/firestore';
import { deleteFile } from '../services/storage';
import { log } from '../utils/logger';

const router = Router();

function toMillis(ts: any): number | null {
  return typeof ts?.toMillis === 'function' ? ts.toMillis() : null;
}

// GET /api/translations?limit=50 - recent records, newest first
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
        starred: Boolean(data.starred),
      };
    });

    res.json({ translations });
  } catch (err: any) {
    log.error('translations', `list failed: ${err.message}`);
    res.status(502).json({ error: 'Failed to load translations' });
  }
});

// GET /api/translations/:id - single record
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
      starred: Boolean(data.starred),
    });
  } catch (err: any) {
    log.error('translations', `get failed: ${err.message}`);
    res.status(502).json({ error: 'Failed to load translation' });
  }
});

// PATCH /api/translations/:id - toggle starred state
router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { starred } = req.body as { starred?: boolean };
    if (typeof starred !== 'boolean') {
      res.status(400).json({ error: 'Expected boolean starred' });
      return;
    }
    const ref = getFirestore().collection('translations').doc(id);
    const doc = await ref.get();
    if (!doc.exists) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    await ref.update({ starred });
    res.json({ id, starred });
  } catch (err: any) {
    log.error('translations', `patch failed: ${err.message}`);
    res.status(502).json({ error: 'Failed to update translation' });
  }
});

// DELETE /api/translations/:id - delete Firestore doc + best-effort delete GCS image
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const ref = getFirestore().collection('translations').doc(id);
    const doc = await ref.get();
    if (!doc.exists) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const imagePath = doc.data()?.imagePath as string | undefined;
    await ref.delete();
    // Only delete the GCS object when this record owns it (matching its own UUID).
    if (imagePath === `captures/${id}.jpg`) {
      deleteFile(imagePath).catch((err) => log.warn('translations', `gcs delete failed: ${err.message}`));
    }
    res.json({ id, deleted: true });
  } catch (err: any) {
    log.error('translations', `delete failed: ${err.message}`);
    res.status(502).json({ error: 'Failed to delete translation' });
  }
});

export default router;

import { Storage } from '@google-cloud/storage';
import { config } from '../config';

let storage: Storage | null = null;

function getStorage(): Storage {
  if (!storage) {
    storage = new Storage({
      projectId: config.projectId || undefined,
    });
  }
  return storage;
}

export function getBucket() {
  return getStorage().bucket(config.bucket);
}

export async function uploadBuffer(
  buffer: Buffer,
  destination: string,
  contentType: string
): Promise<string> {
  const bucket = getBucket();
  const file = bucket.file(destination);

  await file.save(buffer, {
    metadata: {
      contentType,
      cacheControl: 'private, max-age=31536000, immutable',
    },
    resumable: false,
  });

  return destination;
}

export async function downloadBuffer(objectPath: string): Promise<Buffer> {
  const file = getBucket().file(objectPath);
  const [buf] = await file.download();
  return buf;
}

export async function deleteFile(objectPath: string): Promise<void> {
  const file = getBucket().file(objectPath);
  await file.delete({ ignoreNotFound: true });
}

// Stream directly from GCS without extra exists()/getMetadata() round-trips.
export function streamToResponse(
  objectPath: string,
  res: import('express').Response,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const file = getBucket().file(objectPath);
    const readStream = file.createReadStream();
    let started = false;

    readStream.on('error', (err: any) => {
      readStream.unpipe(res);
      if (started || res.headersSent) {
        res.destroy();
        resolve();
        return;
      }
      if (err?.code === 404) {
        reject(new Error('File not found'));
      } else {
        reject(err);
      }
    });

    readStream.on('response', (gcsRes: any) => {
      started = true;
      const contentType = gcsRes?.headers?.['content-type'] || 'image/jpeg';
      res.set('Content-Type', contentType);
      res.set('Cache-Control', 'private, max-age=31536000, immutable');
    });

    res.on('finish', resolve);
    res.on('close', resolve);

    readStream.pipe(res);
  });
}

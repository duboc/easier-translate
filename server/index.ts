import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from './config';
import { errorHandler } from './middleware/errors';
import { attachWebSocketServer } from './ws/live';
import { log } from './utils/logger';

import translateRouter from './routes/translate';
import translationsRouter from './routes/translations';
import imagesRouter from './routes/images';
import ttsRouter from './routes/tts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();

app.use(cors({
  origin: config.allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Requested-With'],
}));

app.use(express.json({ limit: '50mb' }));

// Request logging - API routes only
app.use((req: Request, res: Response, next: NextFunction) => {
  if (!req.path.startsWith('/api')) return next();
  const start = Date.now();
  res.on('finish', () => log.req(req.method, req.path, res.statusCode, Date.now() - start));
  next();
});

app.get('/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'ok' });
});

// Expose the available Live model/region choices to the client.
app.get('/api/live-models', (_req, res) => {
  res.json({ models: config.vertex.live });
});

app.use('/api/translate', translateRouter);
app.use('/api/translations', translationsRouter);
app.use('/api/images', imagesRouter);
app.use('/api/tts', ttsRouter);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use(errorHandler);

// In production, serve the built frontend from dist/
const distPath = path.resolve(__dirname, '..', 'dist');
app.use(
  express.static(distPath, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);
app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(distPath, 'index.html'));
});

const server = http.createServer(app);
attachWebSocketServer(server);

server.listen(config.port, () => {
  log.info('server', `Listening on port ${config.port}`, {
    project: config.projectId,
    capture: config.vertex.capture.model,
    captureFast: config.vertex.captureFast.model,
    live: config.vertex.live[0].model,
    tts: config.vertex.tts.model,
  });
});

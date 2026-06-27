import WebSocket, { WebSocketServer } from 'ws';
import http from 'http';
import { config } from '../config';
import { getAccessToken, getLiveWebSocketUrl, resolveModelPath } from '../services/vertexai';
import { log } from '../utils/logger';

// Live connection lifetime is ~10 min; close a little before that.
const SESSION_TIMEOUT_MS = 9 * 60 * 1000;

export function attachWebSocketServer(server: http.Server) {
  const wss = new WebSocketServer({ server, path: '/ws/live' });

  wss.on('connection', (browserWs: WebSocket) => {
    let upstreamWs: WebSocket | null = null;
    let sessionTimer: NodeJS.Timeout | null = null;
    let isFirstMessage = true;
    const sessionStart = Date.now();

    const cleanup = () => {
      if (sessionTimer) {
        clearTimeout(sessionTimer);
        sessionTimer = null;
      }
      if (upstreamWs) {
        if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
          upstreamWs.close();
        }
        upstreamWs = null;
      }
    };

    sessionTimer = setTimeout(() => {
      log.warn('ws', 'Session timeout reached, closing');
      browserWs.close(1000, 'Session timeout');
      cleanup();
    }, SESSION_TIMEOUT_MS);

    browserWs.on('message', async (data: WebSocket.Data) => {
      const message = data.toString();

      if (isFirstMessage) {
        isFirstMessage = false;

        let setupMsg: any;
        try {
          setupMsg = JSON.parse(message);
        } catch {
          browserWs.close(1008, 'Invalid setup message');
          return;
        }

        // Read region hint + model from the browser's setup, inject the full
        // model resource path, then strip the custom `region` field before forwarding.
        const region = setupMsg.setup?.region || config.vertex.live[0].region;
        const requestedModel = setupMsg.setup?.model || config.vertex.live[0].model;

        if (setupMsg.setup) {
          setupMsg.setup.model = resolveModelPath(requestedModel, region);
          delete setupMsg.setup.region;
        }
        const modifiedMessage = JSON.stringify(setupMsg);

        try {
          const token = await getAccessToken();
          const serviceUrl = getLiveWebSocketUrl(region);
          const wsUrl = `${serviceUrl}?access_token=${encodeURIComponent(token)}`;

          log.info('ws', '→ Live session starting', { model: requestedModel, region });

          upstreamWs = new WebSocket(wsUrl);

          upstreamWs.on('open', () => {
            upstreamWs!.send(modifiedMessage);
          });

          upstreamWs.on('message', (upstreamData: WebSocket.Data) => {
            if (browserWs.readyState === WebSocket.OPEN) {
              browserWs.send(upstreamData.toString());
            }
          });

          upstreamWs.on('close', (code: number, reason: Buffer) => {
            const duration = Math.round((Date.now() - sessionStart) / 1000);
            log.info('ws', `← Live session closed after ${duration}s`, { code, reason: reason.toString() });
            if (browserWs.readyState === WebSocket.OPEN) {
              browserWs.close(1001, reason.toString() || 'Upstream closed');
            }
            cleanup();
          });

          upstreamWs.on('error', (err: Error) => {
            log.error('ws', `Upstream error: ${err.message}`);
            if (browserWs.readyState === WebSocket.OPEN) {
              browserWs.close(1011, 'Upstream connection error');
            }
            cleanup();
          });
        } catch (err: any) {
          log.error('ws', `Failed to connect to Vertex AI: ${err.message}`);
          browserWs.close(1008, 'Authentication failed');
          cleanup();
        }
        return;
      }

      // Subsequent messages (frames, text nudges): forward to Vertex AI.
      if (upstreamWs && upstreamWs.readyState === WebSocket.OPEN) {
        upstreamWs.send(message);
      }
    });

    browserWs.on('close', cleanup);
    browserWs.on('error', (err: Error) => {
      log.error('ws', `Browser WS error: ${err.message}`);
      cleanup();
    });
  });

  return wss;
}

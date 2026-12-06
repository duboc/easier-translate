import WebSocket, { WebSocketServer } from 'ws';
import http from 'http';
import { config } from '../config';
import { getAccessToken, getLiveWebSocketUrl, resolveModelPath } from '../services/vertexai';
import { log } from '../utils/logger';

// Session resumption keeps long chats alive, but cap single WS lifetime safely.
const SESSION_TIMEOUT_MS = 15 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 30 * 1000;
const MAX_PENDING_MESSAGES = 64;

function toSafeCloseCode(code: number): number {
  if (code >= 1000 && code <= 4999 && ![1004, 1005, 1006, 1015].includes(code)) {
    return code;
  }
  return 1001;
}

export function attachWebSocketServer(server: http.Server) {
  const wss = new WebSocketServer({ server, path: '/ws/live' });

  wss.on('connection', (browserWs: WebSocket) => {
    let upstreamWs: WebSocket | null = null;
    let sessionTimer: NodeJS.Timeout | null = null;
    let heartbeatTimer: NodeJS.Timeout | null = null;
    let isAlive = true;
    let isFirstMessage = true;
    const pendingToUpstream: string[] = [];
    const sessionStart = Date.now();

    const cleanup = () => {
      if (sessionTimer) {
        clearTimeout(sessionTimer);
        sessionTimer = null;
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      pendingToUpstream.length = 0;
      if (upstreamWs) {
        if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
          upstreamWs.close();
        }
        upstreamWs = null;
      }
    };

    browserWs.on('pong', () => {
      isAlive = true;
    });

    heartbeatTimer = setInterval(() => {
      if (!isAlive) {
        log.warn('ws', 'Client heartbeat timed out, terminating');
        browserWs.terminate();
        cleanup();
        return;
      }
      isAlive = false;
      if (browserWs.readyState === WebSocket.OPEN) {
        browserWs.ping();
      }
    }, HEARTBEAT_INTERVAL_MS);

    sessionTimer = setTimeout(() => {
      log.warn('ws', 'Session timeout reached, closing');
      if (browserWs.readyState === WebSocket.OPEN) {
        browserWs.close(1000, 'Session timeout');
      }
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

        // Read region hint + model from browser setup, inject full Vertex resource path,
        // then strip the custom `region` field before forwarding.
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

          log.info('ws', '→ Live session starting', {
            model: requestedModel,
            region,
            resumed: Boolean(setupMsg.setup?.session_resumption?.handle),
          });

          upstreamWs = new WebSocket(wsUrl);

          upstreamWs.on('open', () => {
            if (!upstreamWs || upstreamWs.readyState !== WebSocket.OPEN) return;
            upstreamWs.send(modifiedMessage);
            while (pendingToUpstream.length > 0 && upstreamWs.readyState === WebSocket.OPEN) {
              const queued = pendingToUpstream.shift()!;
              upstreamWs.send(queued);
            }
          });

          upstreamWs.on('message', (upstreamData: WebSocket.Data) => {
            if (browserWs.readyState === WebSocket.OPEN) {
              browserWs.send(upstreamData.toString());
            }
          });

          upstreamWs.on('close', (code: number, reason: Buffer) => {
            const duration = Math.round((Date.now() - sessionStart) / 1000);
            const reasonStr = reason.toString().slice(0, 120);
            log.info('ws', `← Live session closed after ${duration}s`, { code, reason: reasonStr });
            if (browserWs.readyState === WebSocket.OPEN) {
              browserWs.close(toSafeCloseCode(code), reasonStr || 'Upstream closed');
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
          if (browserWs.readyState === WebSocket.OPEN) {
            browserWs.close(1008, 'Authentication failed');
          }
          cleanup();
        }
        return;
      }

      // Forward subsequent messages; buffer briefly if upstream is still handshaking.
      if (upstreamWs && upstreamWs.readyState === WebSocket.OPEN) {
        upstreamWs.send(message);
      } else if (pendingToUpstream.length < MAX_PENDING_MESSAGES) {
        pendingToUpstream.push(message);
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

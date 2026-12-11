import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveModelChoice, TargetLang, TutorVoice } from '../types';
import { checkIapSession } from '../services/iapSession';
import {
  arrayBufferToBase64,
  base64ToUint8Array,
  createPcmBlob,
  decodePcm16ToAudioBuffer,
  PcmByteCarry,
} from '../utils/audioUtils';

type TranscriptCb = (text: string, isUser: boolean, isFinal: boolean) => void;

export interface LiveToolCall {
  id: string;
  name: string;
  args: Record<string, any>;
}

type ToolCallCb = (call: LiveToolCall) => void;

export interface ConnectOptions {
  systemInstruction: string;
  choice: LiveModelChoice;
  targetLang: TargetLang;
  voice: TutorVoice;
  initialImageBase64?: string | null;
  initialImageNote?: string;
}

const TUTOR_TOOLS = [
  {
    function_declarations: [
      {
        name: 'highlight_region',
        description:
          'Highlight and cut out a specific kanji, word, line, or menu item from the captured photo so the learner sees the cropped image piece inline in chat and focused on the photo. Call this whenever explaining a specific kanji, phrase, price, or sign region.',
        behavior: 'NON_BLOCKING',
        parameters: {
          type: 'OBJECT',
          properties: {
            box_2d: {
              type: 'ARRAY',
              items: { type: 'INTEGER' },
              description: 'Tight bounding box [ymin, xmin, ymax, xmax] normalized to 0-1000.',
            },
            japanese: {
              type: 'STRING',
              description: 'The exact Japanese text or kanji inside the cutout.',
            },
            reading: {
              type: 'STRING',
              description: 'Romaji (and kana if useful) pronunciation.',
            },
            meaning: {
              type: 'STRING',
              description: 'Short translation or meaning in the user target language.',
            },
            caption: {
              type: 'STRING',
              description: 'Optional short plain-text label shown under the cutout.',
            },
          },
          required: ['box_2d', 'japanese', 'meaning'],
        },
      },
      {
        name: 'show_photo',
        description:
          'Bring the full captured photo back into the conversation stream and expand the visual stage, optionally drawing attention to a region.',
        behavior: 'NON_BLOCKING',
        parameters: {
          type: 'OBJECT',
          properties: {
            caption: {
              type: 'STRING',
              description: 'Short plain-text caption describing what to look at in the photo.',
            },
            box_2d: {
              type: 'ARRAY',
              items: { type: 'INTEGER' },
              description: 'Optional [ymin, xmin, ymax, xmax] (0-1000) highlight box on the photo.',
            },
          },
        },
      },
      {
        name: 'show_study_card',
        description:
          'Display a structured Japanese study card inline in chat (word-by-word breakdown, grammar pattern, practice dialogue lines, or quiz summary) so the learner can read kanji, romaji, and meanings clearly while your spoken audio stays short and natural without markdown or symbols.',
        behavior: 'NON_BLOCKING',
        parameters: {
          type: 'OBJECT',
          properties: {
            kind: {
              type: 'STRING',
              enum: ['breakdown', 'grammar', 'dialogue', 'quiz'],
              description: 'Type of study card.',
            },
            title: {
              type: 'STRING',
              description: 'Short plain-text title in the user target language.',
            },
            items: {
              type: 'ARRAY',
              description: '2 to 6 structured Japanese lines or vocabulary pieces.',
              items: {
                type: 'OBJECT',
                properties: {
                  japanese: { type: 'STRING', description: 'Japanese kanji/kana text.' },
                  reading: { type: 'STRING', description: 'Romaji pronunciation.' },
                  meaning: { type: 'STRING', description: 'Meaning in the user target language.' },
                  note: { type: 'STRING', description: 'Optional short grammar, kanji, or politeness note.' },
                },
                required: ['japanese', 'meaning'],
              },
            },
          },
          required: ['kind', 'title', 'items'],
        },
      },
    ],
  },
];

// Shared singleton output AudioContext + AnalyserNode so tap gestures unlock iOS Safari audio
// and the UI can animate smoothly at 60fps from live tutor voice energy.
let sharedOutputCtx: AudioContext | null = null;
let sharedOutputAnalyser: AnalyserNode | null = null;
const analyserScratch = new Uint8Array(32);

export function unlockOutputAudio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedOutputCtx || sharedOutputCtx.state === 'closed') {
    sharedOutputCtx = new Ctor({ sampleRate: 24000 });
    sharedOutputAnalyser = sharedOutputCtx.createAnalyser();
    sharedOutputAnalyser.fftSize = 64;
    sharedOutputAnalyser.smoothingTimeConstant = 0.72;
    sharedOutputAnalyser.connect(sharedOutputCtx.destination);
  }
  if (sharedOutputCtx.state === 'suspended') {
    sharedOutputCtx.resume().catch(() => {});
  }
  return sharedOutputCtx;
}

function readAnalyserRms(node: AnalyserNode | null): number {
  if (!node) return 0;
  node.getByteTimeDomainData(analyserScratch);
  let sum = 0;
  for (let i = 0; i < analyserScratch.length; i++) {
    const v = (analyserScratch[i] - 128) / 128;
    sum += v * v;
  }
  return Math.min(1, Math.sqrt(sum / analyserScratch.length) * 3.4);
}

function makeInputAudioContext(): AudioContext {
  const Ctor = window.AudioContext || (window as any).webkitAudioContext;
  return new Ctor({ sampleRate: 16000 });
}

export type LiveStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

interface UseConversationReturn {
  status: LiveStatus;
  isConnected: boolean;
  isSpeaking: boolean;
  isThinking: boolean;
  isMuted: boolean;
  micError: string | null;
  error: string | null;
  sessionExpired: boolean;
  connect: (opts: ConnectOptions) => Promise<void>;
  reconnect: () => Promise<void>;
  disconnect: () => void;
  toggleMute: () => Promise<void>;
  sendText: (text: string) => void;
  sendImageTurn: (base64Jpeg: string, text?: string, triggerReply?: boolean) => void;
  stopSpeaking: () => void;
  getOutputLevel: () => number;
  getMicLevel: () => number;
  setOnTranscript: (cb: TranscriptCb) => void;
  setOnToolCall: (cb: ToolCallCb) => void;
}

/**
 * Gemini 3.8 Live conversation hook:
 * - Synchronous PCM16 decoding with odd-byte carry & 80ms jitter buffer (eliminates mid-sentence drops).
 * - Processes every part in serverContent.modelTurn.parts.
 * - Lazy mic capture via AudioWorkletNode (30ms 16kHz chunks, echoCancellation enabled).
 * - Supports image grounding, NON_BLOCKING visual tool calls, audio-reactive telemetry, and session resumption.
 */
export function useConversation(): UseConversationReturn {
  const [status, setStatus] = useState<LiveStatus>('idle');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);

  const onTranscriptRef = useRef<TranscriptCb | null>(null);
  const onToolCallRef = useRef<ToolCallCb | null>(null);
  const setOnTranscript = useCallback((cb: TranscriptCb) => {
    onTranscriptRef.current = cb;
  }, []);
  const setOnToolCall = useCallback((cb: ToolCallCb) => {
    onToolCallRef.current = cb;
  }, []);

  const inputCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const scriptProcRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const nextStartRef = useRef(0);
  const scheduledRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const carryByteRef = useRef<PcmByteCarry>({ byte: null });
  const msgChainRef = useRef<Promise<void>>(Promise.resolve());

  const modelTrRef = useRef('');
  const userTrRef = useRef('');
  const resumptionHandleRef = useRef<string | null>(null);
  const lastOptsRef = useRef<ConnectOptions | null>(null);
  const manualDisconnectRef = useRef(false);
  const isMutedRef = useRef(true);

  const stopPlayback = useCallback(() => {
    scheduledRef.current.forEach((s) => {
      try {
        s.onended = null;
        s.stop();
      } catch {}
    });
    scheduledRef.current.clear();
    nextStartRef.current = 0;
    carryByteRef.current.byte = null;
    setIsSpeaking(false);
  }, []);

  const teardownMic = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    sourceNodeRef.current?.disconnect();
    sourceNodeRef.current = null;
    micAnalyserRef.current?.disconnect();
    micAnalyserRef.current = null;
    workletRef.current?.disconnect();
    workletRef.current = null;
    scriptProcRef.current?.disconnect();
    scriptProcRef.current = null;
    inputCtxRef.current?.close().catch(() => {});
    inputCtxRef.current = null;
    isMutedRef.current = true;
    setIsMuted(true);
  }, []);

  const closeSocketOnly = useCallback(() => {
    if (wsRef.current) {
      const ws = wsRef.current;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'Client disconnect');
      }
      wsRef.current = null;
    }
  }, []);

  const cleanup = useCallback(() => {
    manualDisconnectRef.current = true;
    closeSocketOnly();
    teardownMic();
    stopPlayback();
    modelTrRef.current = '';
    userTrRef.current = '';
    resumptionHandleRef.current = null;
    setIsThinking(false);
    setStatus('idle');
  }, [closeSocketOnly, teardownMic, stopPlayback]);

  useEffect(() => () => cleanup(), [cleanup]);

  // On mobile app-switch/screen dim: mute mic instead of destroying the live session.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && !isMutedRef.current) {
        streamRef.current?.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
        isMutedRef.current = true;
        setIsMuted(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const ensureMicReady = useCallback(async (): Promise<boolean> => {
    if (streamRef.current && inputCtxRef.current) {
      if (inputCtxRef.current.state === 'suspended') {
        await inputCtxRef.current.resume().catch(() => {});
      }
      return true;
    }

    setMicError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const ctx = makeInputAudioContext();
      inputCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume();

      const src = ctx.createMediaStreamSource(stream);
      sourceNodeRef.current = src;

      const micAnalyser = ctx.createAnalyser();
      micAnalyser.fftSize = 64;
      micAnalyser.smoothingTimeConstant = 0.72;
      src.connect(micAnalyser);
      micAnalyserRef.current = micAnalyser;

      const sendPcmBytes = (pcmBuf: ArrayBuffer) => {
        const ws = wsRef.current;
        if (!isMutedRef.current && ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              realtime_input: {
                audio: {
                  mime_type: 'audio/pcm;rate=16000',
                  data: arrayBufferToBase64(pcmBuf),
                },
              },
            })
          );
        }
      };

      if (ctx.audioWorklet) {
        try {
          await ctx.audioWorklet.addModule('/pcm-worklet.js', { credentials: 'include' });
          const worklet = new AudioWorkletNode(ctx, 'pcm16-downsampler');
          worklet.port.onmessage = (ev) => {
            if (ev.data instanceof ArrayBuffer) sendPcmBytes(ev.data);
          };
          src.connect(worklet);
          // Connect through silent gain so browsers keep processing without audible loopback.
          const silentGain = ctx.createGain();
          silentGain.gain.value = 0;
          worklet.connect(silentGain);
          silentGain.connect(ctx.destination);
          workletRef.current = worklet;
          return true;
        } catch {
          // Fall through to ScriptProcessorNode fallback below.
        }
      }

      const proc = ctx.createScriptProcessor(1024, 1, 1);
      proc.onaudioprocess = (e) => {
        const ws = wsRef.current;
        if (!isMutedRef.current && ws && ws.readyState === WebSocket.OPEN) {
          const blob = createPcmBlob(e.inputBuffer.getChannelData(0), ctx.sampleRate);
          ws.send(JSON.stringify({ realtime_input: { audio: { mime_type: blob.mimeType, data: blob.data } } }));
        }
      };
      src.connect(proc);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      proc.connect(silentGain);
      silentGain.connect(ctx.destination);
      scriptProcRef.current = proc;
      return true;
    } catch (err: any) {
      setMicError(err?.message || 'Microphone access denied');
      return false;
    }
  }, []);

  const schedulePcmBase64 = useCallback((b64: string) => {
    const outCtx = unlockOutputAudio();
    if (!outCtx) return;

    const bytes = base64ToUint8Array(b64);
    const buffer = decodePcm16ToAudioBuffer(bytes, outCtx, 24000, carryByteRef.current);
    if (!buffer) return;

    setIsThinking(false);
    setIsSpeaking(true);
    const now = outCtx.currentTime;
    // Small 80ms lookahead buffer on fresh bursts smooths out mobile network jitter.
    if (nextStartRef.current < now + 0.02) {
      nextStartRef.current = now + 0.08;
    }

    const node = outCtx.createBufferSource();
    node.buffer = buffer;
    node.connect(sharedOutputAnalyser || outCtx.destination);
    node.start(nextStartRef.current);
    nextStartRef.current += buffer.duration;
    scheduledRef.current.add(node);

    node.onended = () => {
      scheduledRef.current.delete(node);
      if (scheduledRef.current.size === 0) {
        setIsSpeaking(false);
      }
    };
  }, []);

  const openSession = useCallback(
    async (opts: ConnectOptions, isResume: boolean) => {
      manualDisconnectRef.current = false;
      lastOptsRef.current = opts;
      setError(null);
      setSessionExpired(false);
      setStatus(isResume ? 'reconnecting' : 'connecting');

      closeSocketOnly();
      unlockOutputAudio();

      // Verify IAP cookie before WS upgrade so an expired cookie doesn't surface as a cryptic socket failure.
      const sessionOk = await checkIapSession();
      if (!sessionOk) {
        setSessionExpired(true);
        setStatus('disconnected');
        return;
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
      wsRef.current = ws;

      const handleMessage = (rawText: string) => {
        let msg: any;
        try {
          msg = JSON.parse(rawText);
        } catch {
          return;
        }

        if (msg.setupComplete !== undefined) {
          setStatus('connected');
          // Seed the captured image into the Live session so the tutor literally sees it.
          if (!isResume && opts.initialImageBase64 && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                client_content: {
                  turns: [
                    {
                      role: 'user',
                      parts: [
                        { inline_data: { mime_type: 'image/jpeg', data: opts.initialImageBase64 } },
                        {
                          text:
                            opts.initialImageNote ||
                            'Here is the Japanese photo I just captured. Wait for my question before speaking.',
                        },
                      ],
                    },
                  ],
                  turn_complete: false,
                },
              })
            );
          }
          return;
        }

        if (msg.sessionResumptionUpdate?.newHandle) {
          resumptionHandleRef.current = msg.sessionResumptionUpdate.newHandle;
        }

        if (msg.goAway && lastOptsRef.current) {
          // Gracefully hand off to a new WebSocket using the resumption handle.
          openSession(lastOptsRef.current, true).catch(() => {});
          return;
        }

        if (msg.toolCall?.functionCalls?.length) {
          const functionResponses: any[] = [];
          for (const fc of msg.toolCall.functionCalls) {
            onToolCallRef.current?.({
              id: fc.id,
              name: fc.name,
              args: fc.args || {},
            });
            functionResponses.push({
              id: fc.id,
              name: fc.name,
              response: { result: 'Displayed on user screen.' },
              scheduling: 'WHEN_IDLE',
            });
          }
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ tool_response: { function_responses: functionResponses } }));
          }
          return;
        }

        const sc = msg.serverContent;
        if (!sc) return;

        if (sc.interrupted) {
          stopPlayback();
          setIsThinking(false);
          if (modelTrRef.current) {
            onTranscriptRef.current?.(modelTrRef.current, false, true);
            modelTrRef.current = '';
          }
          return;
        }

        if (sc.outputTranscription?.text) {
          setIsThinking(false);
          modelTrRef.current += sc.outputTranscription.text;
          onTranscriptRef.current?.(modelTrRef.current, false, false);
        }

        if (sc.inputTranscription?.text) {
          userTrRef.current += sc.inputTranscription.text;
          onTranscriptRef.current?.(userTrRef.current, true, false);
        }

        // Process EVERY part in modelTurn.parts (never .find()), synchronously in order.
        const parts = sc.modelTurn?.parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (part?.inlineData?.data) {
              schedulePcmBase64(part.inlineData.data);
            }
          }
        }

        if (sc.turnComplete) {
          carryByteRef.current.byte = null;
          setIsThinking(false);
          if (modelTrRef.current) {
            onTranscriptRef.current?.(modelTrRef.current, false, true);
            modelTrRef.current = '';
          }
          if (userTrRef.current) {
            onTranscriptRef.current?.(userTrRef.current, true, true);
            userTrRef.current = '';
          }
        }
      };

      await new Promise<void>((resolve, reject) => {
        let settled = false;

        ws.onopen = () => {
          const langCode = opts.targetLang === 'pt' ? 'pt-BR' : 'en-US';
          const setupPayload: Record<string, any> = {
            model: opts.choice.model,
            region: opts.choice.region,
            generation_config: {
              response_modalities: ['AUDIO'],
              speech_config: {
                voice_config: {
                  prebuilt_voice_config: { voice_name: opts.voice },
                },
                language_code: langCode,
              },
            },
            input_audio_transcription: {},
            output_audio_transcription: {},
            session_resumption: isResume && resumptionHandleRef.current ? { handle: resumptionHandleRef.current } : {},
            context_window_compression: { sliding_window: {} },
            system_instruction: { parts: [{ text: opts.systemInstruction }] },
            tools: TUTOR_TOOLS,
          };
          ws.send(JSON.stringify({ setup: setupPayload }));
        };

        ws.onmessage = (event) => {
          if (typeof event.data === 'string') {
            const text = event.data;
            msgChainRef.current = msgChainRef.current.then(() => {
              handleMessage(text);
              if (!settled && text.includes('"setupComplete"')) {
                settled = true;
                resolve();
              }
            });
          } else if (event.data instanceof Blob) {
            const blob = event.data;
            msgChainRef.current = msgChainRef.current.then(async () => {
              const text = await blob.text();
              handleMessage(text);
              if (!settled && text.includes('"setupComplete"')) {
                settled = true;
                resolve();
              }
            });
          }
        };

        ws.onerror = () => {
          if (!settled) {
            settled = true;
            checkIapSession()
              .then((ok) => {
                if (!ok) {
                  setSessionExpired(true);
                  setError(null);
                } else {
                  setError('Connection error');
                }
              })
              .catch(() => setError('Connection error'));
            reject(new Error('WebSocket failed'));
          } else {
            setError('Connection error');
          }
        };

        ws.onclose = (ev) => {
          stopPlayback();
          setIsThinking(false);
          if (modelTrRef.current) {
            onTranscriptRef.current?.(modelTrRef.current, false, true);
            modelTrRef.current = '';
          }
          if (!manualDisconnectRef.current) {
            setStatus('disconnected');
            if (ev.code !== 1000 && ev.reason) {
              setError(ev.reason);
            }
          }
          if (!settled) {
            settled = true;
            reject(new Error(ev.reason || 'Connection closed'));
          }
        };
      }).catch((err: any) => {
        if (!manualDisconnectRef.current) {
          if (err?.message !== 'WebSocket failed') {
            setError(err?.message || 'Failed to connect');
          }
          setStatus('disconnected');
        }
      });
    },
    [closeSocketOnly, schedulePcmBase64, stopPlayback]
  );

  const connect = useCallback(
    async (opts: ConnectOptions) => {
      resumptionHandleRef.current = null;
      await openSession(opts, false);
    },
    [openSession]
  );

  const reconnect = useCallback(async () => {
    if (!lastOptsRef.current) return;
    await openSession(lastOptsRef.current, Boolean(resumptionHandleRef.current));
  }, [openSession]);

  const toggleMute = useCallback(async () => {
    unlockOutputAudio();
    if (isMutedRef.current) {
      const ok = await ensureMicReady();
      if (!ok) return;
      streamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      isMutedRef.current = false;
      setIsMuted(false);
    } else {
      streamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      isMutedRef.current = true;
      setIsMuted(true);
    }
  }, [ensureMicReady]);

  const sendText = useCallback(
    (text: string) => {
      unlockOutputAudio();
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        stopPlayback();
        setIsThinking(true);
        ws.send(
          JSON.stringify({
            client_content: {
              turns: [{ role: 'user', parts: [{ text }] }],
              turn_complete: true,
            },
          })
        );
      }
    },
    [stopPlayback]
  );

  const sendImageTurn = useCallback(
    (base64Jpeg: string, text?: string, triggerReply = true) => {
      unlockOutputAudio();
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        if (triggerReply) {
          stopPlayback();
          setIsThinking(true);
        }
        const parts: any[] = [{ inline_data: { mime_type: 'image/jpeg', data: base64Jpeg } }];
        if (text) parts.push({ text });
        ws.send(
          JSON.stringify({
            client_content: {
              turns: [{ role: 'user', parts }],
              turn_complete: triggerReply,
            },
          })
        );
      }
    },
    [stopPlayback]
  );

  const getOutputLevel = useCallback(() => readAnalyserRms(sharedOutputAnalyser), []);
  const getMicLevel = useCallback(() => (isMutedRef.current ? 0 : readAnalyserRms(micAnalyserRef.current)), []);

  return {
    status,
    isConnected: status === 'connected',
    isSpeaking,
    isThinking,
    isMuted,
    micError,
    error,
    sessionExpired,
    connect,
    reconnect,
    disconnect: cleanup,
    toggleMute,
    sendText,
    sendImageTurn,
    stopSpeaking: stopPlayback,
    getOutputLevel,
    getMicLevel,
    setOnTranscript,
    setOnToolCall,
  };
}

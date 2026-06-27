import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveModelChoice } from '../types';
import { base64ToUint8Array, createPcmBlob, decodeAudioData } from '../utils/audioUtils';

type TranscriptCb = (text: string, isUser: boolean, isFinal: boolean) => void;

function makeAudioContext(sampleRate: number): AudioContext {
  const Ctor = window.AudioContext || (window as any).webkitAudioContext;
  return new Ctor({ sampleRate });
}

interface UseConversationReturn {
  isConnected: boolean;
  isSpeaking: boolean;
  isMuted: boolean;
  error: string | null;
  connect: (systemInstruction: string, choice: LiveModelChoice) => Promise<void>;
  disconnect: () => void;
  toggleMute: () => Promise<void>;
  sendText: (text: string) => void;
  stopSpeaking: () => void;
  setOnTranscript: (cb: TranscriptCb) => void;
}

/**
 * Gemini Live conversation seeded with the captured translation.
 * Native-audio model: AUDIO out (played) + input/output transcription (shown as text).
 * Supports both spoken input (mic) and typed input (sendText).
 */
export function useConversation(): UseConversationReturn {
  const [isConnected, setIsConnected] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const onTranscriptRef = useRef<TranscriptCb | null>(null);
  const setOnTranscript = useCallback((cb: TranscriptCb) => { onTranscriptRef.current = cb; }, []);

  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const nextStartRef = useRef(0);
  const scheduledRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const modelTrRef = useRef('');
  const userTrRef = useRef('');

  const cleanup = useCallback(() => {
    if (wsRef.current) {
      const ws = wsRef.current;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
      wsRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    sourceNodeRef.current?.disconnect();
    sourceNodeRef.current = null;
    processorRef.current?.disconnect();
    processorRef.current = null;
    inputCtxRef.current?.close().catch(() => {});
    inputCtxRef.current = null;
    outputCtxRef.current?.close().catch(() => {});
    outputCtxRef.current = null;
    scheduledRef.current.forEach((s) => { try { s.stop(); } catch {} });
    scheduledRef.current.clear();
    nextStartRef.current = 0;
    modelTrRef.current = '';
    userTrRef.current = '';
    setIsConnected(false);
    setIsSpeaking(false);
    setIsMuted(true);
  }, []);

  useEffect(() => () => cleanup(), [cleanup]);

  useEffect(() => {
    const onVisibility = () => { if (document.hidden && wsRef.current) cleanup(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [cleanup]);

  const toggleMute = useCallback(async () => {
    if (inputCtxRef.current?.state === 'suspended') await inputCtxRef.current.resume();
    if (outputCtxRef.current?.state === 'suspended') await outputCtxRef.current.resume();
    setIsMuted((prev) => {
      const next = !prev;
      streamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
      return next;
    });
  }, []);

  const connect = useCallback(async (systemInstruction: string, choice: LiveModelChoice) => {
    setError(null);
    try {
      inputCtxRef.current = makeAudioContext(16000);
      outputCtxRef.current = makeAudioContext(24000);
      const localInput = inputCtxRef.current;
      const localOutput = outputCtxRef.current;

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const track = stream.getAudioTracks()[0];
      if (track) { track.enabled = false; setIsMuted(true); }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
      wsRef.current = ws;

      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => {
          ws.send(JSON.stringify({
            setup: {
              model: choice.model,
              region: choice.region,
              generation_config: { response_modalities: ['AUDIO'] },
              input_audio_transcription: {},
              output_audio_transcription: {},
              system_instruction: { parts: [{ text: systemInstruction }] },
            },
          }));
        };

        ws.onmessage = async (event) => {
          let msg: any;
          try {
            msg = JSON.parse(typeof event.data === 'string' ? event.data : await (event.data as Blob).text());
          } catch { return; }

          if (msg.setupComplete !== undefined) {
            setIsConnected(true);
            // Mic → PCM → realtime_input audio (only flows while unmuted)
            const src = localInput.createMediaStreamSource(stream);
            const proc = localInput.createScriptProcessor(4096, 1, 1);
            proc.onaudioprocess = (e) => {
              if (streamRef.current?.getAudioTracks()[0]?.enabled && ws.readyState === WebSocket.OPEN) {
                const blob = createPcmBlob(e.inputBuffer.getChannelData(0));
                ws.send(JSON.stringify({ realtime_input: { audio: { mime_type: blob.mimeType, data: blob.data } } }));
              }
            };
            src.connect(proc);
            proc.connect(localInput.destination);
            sourceNodeRef.current = src;
            processorRef.current = proc;
            resolve();
            return;
          }

          const sc = msg.serverContent;
          if (!sc) return;

          if (sc.outputTranscription?.text) {
            modelTrRef.current += sc.outputTranscription.text;
            onTranscriptRef.current?.(modelTrRef.current, false, false);
          }
          if (sc.inputTranscription?.text) {
            userTrRef.current += sc.inputTranscription.text;
            onTranscriptRef.current?.(userTrRef.current, true, false);
          }
          if (sc.turnComplete) {
            if (modelTrRef.current) { onTranscriptRef.current?.(modelTrRef.current, false, true); modelTrRef.current = ''; }
            if (userTrRef.current) { onTranscriptRef.current?.(userTrRef.current, true, true); userTrRef.current = ''; }
          }

          const audioPart = sc.modelTurn?.parts?.find((p: any) => p.inlineData?.data);
          const b64 = audioPart?.inlineData?.data;
          if (b64) {
            if (localOutput.state === 'suspended') { try { await localOutput.resume(); } catch {} }
            setIsSpeaking(true);
            try {
              const buffer = await decodeAudioData(base64ToUint8Array(b64), localOutput, 24000, 1);
              const now = localOutput.currentTime;
              if (nextStartRef.current < now) nextStartRef.current = now;
              const node = localOutput.createBufferSource();
              node.buffer = buffer;
              node.connect(localOutput.destination);
              node.start(nextStartRef.current);
              nextStartRef.current += buffer.duration;
              scheduledRef.current.add(node);
              node.onended = () => {
                scheduledRef.current.delete(node);
                if (scheduledRef.current.size === 0) setIsSpeaking(false);
              };
            } catch (e) { console.error('[audio] playback error', e); }
          }

          if (sc.interrupted) {
            scheduledRef.current.forEach((s) => { try { s.stop(); } catch {} });
            scheduledRef.current.clear();
            nextStartRef.current = 0;
            setIsSpeaking(false);
            modelTrRef.current = '';
          }
        };

        ws.onerror = () => { setError('Connection error'); reject(new Error('WebSocket failed')); };
        ws.onclose = () => { setIsConnected(false); cleanup(); };
      });
    } catch (err: any) {
      setError(err.message || 'Failed to start conversation');
      cleanup();
    }
  }, [cleanup]);

  const sendText = useCallback((text: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ realtime_input: { text } }));
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    scheduledRef.current.forEach((s) => { try { s.stop(); } catch {} });
    scheduledRef.current.clear();
    nextStartRef.current = 0;
    setIsSpeaking(false);
  }, []);

  return { isConnected, isSpeaking, isMuted, error, connect, disconnect: cleanup, toggleMute, sendText, stopSpeaking, setOnTranscript };
}

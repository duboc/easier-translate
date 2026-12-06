import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChatMessage,
  DetectedRegion,
  LiveModelChoice,
  SpotlightRegion,
  TargetLang,
  TranslationResult,
  TutorVoice,
} from '../types';
import { LiveToolCall, unlockOutputAudio, useConversation } from '../hooks/useConversation';
import { VisualStage } from './VisualStage';
import { cropBoxFromImage, downscaleDataUrl, fileToDataUrl, imageUrlToBase64, stripDataUrl } from '../utils/image';
import { playJapaneseAudio } from '../utils/tts';
import { t } from '../utils/i18n';

interface ConversationPanelProps {
  result: TranslationResult;
  imageSrc: string | null;
  liveModel: LiveModelChoice | null;
  targetLang: TargetLang;
  voice: TutorVoice;
  initialPrompt?: { text: string; region?: DetectedRegion } | null;
  onClose: () => void;
}

const LANG_LOCK: Record<TargetLang, string> = {
  pt: 'Brazilian Portuguese (Português do Brasil)',
  en: 'English',
};

function describeResult(r: TranslationResult): string {
  const lines: string[] = [];
  if (r.title) lines.push(`Title: ${r.title}`);
  lines.push(`Type: ${r.format}`);
  if (r.rawJapanese) {
    lines.push(`Full Japanese text detected:\n${r.rawJapanese}`);
  }
  switch (r.format) {
    case 'text':
      lines.push(`Translation: ${r.text}`);
      if (r.original) lines.push(`Original JP: ${r.original}${r.reading ? ` (${r.reading})` : ''}`);
      break;
    case 'list':
      lines.push('Items:');
      r.items.forEach((i) =>
        lines.push(`- ${i.translation}${i.original ? ` (JP: ${i.original}${i.reading ? `, ${i.reading}` : ''})` : ''}`)
      );
      break;
    case 'keyvalue':
      r.pairs.forEach((p) =>
        lines.push(`- ${p.key}: ${p.value}${p.original ? ` (JP: ${p.original}${p.reading ? `, ${p.reading}` : ''})` : ''}`)
      );
      break;
    case 'table':
      lines.push(`Columns: ${r.table.headers.join(' | ')}`);
      r.table.rows.forEach((row) => lines.push(`- ${row.join(' | ')}`));
      break;
  }
  if (r.regions && r.regions.length > 0) {
    lines.push('\nDetected visual regions (normalized box_2d [ymin, xmin, ymax, xmax] 0-1000):');
    r.regions.forEach((reg) => {
      lines.push(
        `- ${reg.id}: "${reg.japanese}"${reg.reading ? ` (${reg.reading})` : ''} = "${reg.translation}" at box_2d [${reg.box_2d.join(', ')}]`
      );
    });
  }
  if (r.notes) lines.push(`Notes: ${r.notes}`);
  return lines.join('\n');
}

function buildSystemInstruction(r: TranslationResult, targetLang: TargetLang): string {
  const lang = LANG_LOCK[targetLang];
  return `You are a warm, encouraging Japanese language tutor speaking aloud to a learner.
RESPOND IN ${lang.toUpperCase()}. YOU MUST RESPOND UNMISTAKABLY IN ${lang} (except when pronouncing Japanese words or phrases as examples).

CRITICAL VOICE CHANNEL RULES:
- Never use emojis, markdown formatting, asterisks, hashtags, brackets, or bullet lists. Your output is spoken directly over an audio stream.
- Keep every spoken turn concise (2 to 4 short, natural sentences), then pause and invite the learner to respond or practice. Never deliver long monologues.

VISUAL CONTEXT AND TOOLS:
You can see the exact Japanese photo the learner captured, along with these extracted notes and coordinates:
${describeResult(r)}

You have two visual tools to connect your spoken lesson with the photo:
- highlight_region(box_2d, japanese, reading, meaning, caption): ALWAYS call this whenever you point out or explain a specific kanji, word, menu item, price, or sign region from the photo. Use the detected box_2d coordinates above when matching a listed region, or estimate a tight [ymin, xmin, ymax, xmax] (0-1000) box directly from the image for any individual kanji or word. Calling this crops and displays the cutout right in the chat!
- show_photo(caption, box_2d?): Call this whenever you want to bring the full photo back into the conversation stream for overview or comparison.

TEACHING STYLE:
- Explain meaning, register/politeness, pronunciation (romaji), and word-by-word kanji breakdowns clearly.
- When asked for a practice dialogue, give one short line at a time so the learner can repeat or answer back.`;
}

function normalizeBox(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((v) => Math.max(0, Math.min(1000, Math.round(Number(v) || 0))));
  if (nums[2] <= nums[0] || nums[3] <= nums[1]) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

export const ConversationPanel: React.FC<ConversationPanelProps> = ({
  result,
  imageSrc,
  liveModel,
  targetLang,
  voice,
  initialPrompt,
  onClose,
}) => {
  const copy = t(targetLang);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [activePhotoSrc, setActivePhotoSrc] = useState<string | null>(imageSrc);
  const [stageMode, setStageMode] = useState<'compact' | 'collapsed' | 'expanded'>(imageSrc ? 'compact' : 'collapsed');
  const [spotlight, setSpotlight] = useState<SpotlightRegion | null>(null);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activePhotoRef = useRef<string | null>(imageSrc);
  const idRef = useRef(0);
  const startedRef = useRef(false);

  useEffect(() => {
    activePhotoRef.current = activePhotoSrc;
  }, [activePhotoSrc]);

  const {
    status,
    isConnected,
    isSpeaking,
    isMuted,
    micError,
    error,
    connect,
    reconnect,
    disconnect,
    toggleMute,
    sendText,
    sendImageTurn,
    stopSpeaking,
    setOnTranscript,
    setOnToolCall,
  } = useConversation();

  const nextId = () => `m${idRef.current++}`;

  // Merge streaming transcripts into the last same-role text bubble; keep visual cards separate.
  const addTranscript = useCallback((text: string, role: 'user' | 'model', isFinal: boolean) => {
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role && last.streaming && !last.visual) {
        return [...prev.slice(0, -1), { ...last, text, streaming: !isFinal }];
      }
      return [...prev, { id: nextId(), role, text, streaming: !isFinal }];
    });
  }, []);

  useEffect(() => {
    setOnTranscript((text, isUser, isFinal) => addTranscript(text, isUser ? 'user' : 'model', isFinal));
  }, [setOnTranscript, addTranscript]);

  // Handle Live agent visual tools: crop kanji/region cutouts and bring photos into chat!
  const handleToolCall = useCallback(async (call: LiveToolCall) => {
    const src = activePhotoRef.current;

    if (call.name === 'highlight_region') {
      const box = normalizeBox(call.args.box_2d);
      const japanese = String(call.args.japanese || '').trim();
      const reading = call.args.reading ? String(call.args.reading).trim() : undefined;
      const meaning = String(call.args.meaning || '').trim();
      const caption = call.args.caption ? String(call.args.caption).trim() : undefined;

      if (box) {
        setSpotlight({
          id: call.id,
          box_2d: box,
          japanese,
          reading,
          meaning,
          source: 'tutor',
        });
        setStageMode((prev) => (prev === 'collapsed' ? 'compact' : prev));
      }

      const croppedDataUrl = src && box ? (await cropBoxFromImage(src, box)) || undefined : undefined;
      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          role: 'model',
          text: '',
          visual: {
            id: call.id,
            kind: 'cutout',
            box_2d: box || undefined,
            croppedDataUrl,
            photoUrl: src || undefined,
            japanese,
            reading,
            meaning,
            caption,
          },
        },
      ]);
      return;
    }

    if (call.name === 'show_photo') {
      const box = normalizeBox(call.args.box_2d);
      const caption = call.args.caption ? String(call.args.caption).trim() : copy.photoStage;
      if (box) {
        setSpotlight({
          id: call.id,
          box_2d: box,
          japanese: '',
          meaning: caption,
          source: 'tutor',
        });
      }
      if (src) {
        setStageMode((prev) => (prev === 'collapsed' ? 'compact' : prev));
        setMessages((prev) => [
          ...prev,
          {
            id: nextId(),
            role: 'model',
            text: '',
            visual: {
              id: call.id,
              kind: 'photo',
              box_2d: box || undefined,
              photoUrl: src,
              caption,
            },
          },
        ]);
      }
    }
  }, [copy.photoStage]);

  useEffect(() => {
    setOnToolCall((call) => {
      handleToolCall(call).catch(() => {});
    });
  }, [setOnToolCall, handleToolCall]);

  // Connect once on mount, seeding the actual photo into the Live session.
  useEffect(() => {
    if (startedRef.current || !liveModel) return;
    startedRef.current = true;

    let cancelled = false;
    (async () => {
      const initialImageBase64 = imageSrc ? await imageUrlToBase64(imageSrc, 768, 0.8) : null;
      if (cancelled) return;
      await connect({
        systemInstruction: buildSystemInstruction(result, targetLang),
        choice: liveModel,
        targetLang,
        voice,
        initialImageBase64,
      });

      // If opened by tapping a specific region on the frozen photo, immediately ask about it!
      if (!cancelled && initialPrompt?.text) {
        if (initialPrompt.region && imageSrc) {
          const reg = initialPrompt.region;
          setSpotlight({
            id: reg.id,
            box_2d: reg.box_2d,
            japanese: reg.japanese,
            reading: reg.reading,
            meaning: reg.translation,
            source: 'user',
          });
          const cropped = (await cropBoxFromImage(imageSrc, reg.box_2d)) || undefined;
          setMessages((prev) => [
            ...prev,
            {
              id: nextId(),
              role: 'user',
              text: initialPrompt.text,
              visual: {
                id: `u-${reg.id}`,
                kind: 'cutout',
                box_2d: reg.box_2d,
                croppedDataUrl: cropped,
                japanese: reg.japanese,
                reading: reg.reading,
                meaning: reg.translation,
              },
            },
          ]);
        } else {
          setMessages((prev) => [...prev, { id: nextId(), role: 'user', text: initialPrompt.text }]);
        }
        sendText(initialPrompt.text);
      }
    })();

    return () => {
      cancelled = true;
      disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages]);

  const send = useCallback(
    (text: string) => {
      unlockOutputAudio();
      const trimmed = text.trim();
      if (!trimmed || !isConnected) return;
      setMessages((prev) => [...prev, { id: nextId(), role: 'user', text: trimmed }]);
      sendText(trimmed);
      setInputValue('');
    },
    [isConnected, sendText]
  );

  // User taps a detected Japanese box on the photo stage -> crop & ask tutor about that exact part.
  const handleSelectRegion = useCallback(
    async (region: DetectedRegion) => {
      unlockOutputAudio();
      setSpotlight({
        id: region.id,
        box_2d: region.box_2d,
        japanese: region.japanese,
        reading: region.reading,
        meaning: region.translation,
        source: 'user',
      });
      if (!isConnected) return;

      const prompt =
        targetLang === 'pt'
          ? `Explique esta parte da foto: "${region.japanese}" (em box_2d [${region.box_2d.join(', ')}]). Como se pronuncia e o que significa cada kanji?`
          : `Explain this part of the photo: "${region.japanese}" (at box_2d [${region.box_2d.join(', ')}]). How is it pronounced and what does each kanji mean?`;

      const croppedDataUrl = activePhotoRef.current
        ? (await cropBoxFromImage(activePhotoRef.current, region.box_2d)) || undefined
        : undefined;

      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          role: 'user',
          text:
            targetLang === 'pt'
              ? `Explique "${region.japanese}"`
              : `Explain "${region.japanese}"`,
          visual: {
            id: `tap-${Date.now()}`,
            kind: 'cutout',
            box_2d: region.box_2d,
            croppedDataUrl,
            japanese: region.japanese,
            reading: region.reading,
            meaning: region.translation,
          },
        },
      ]);
      sendText(prompt);
    },
    [isConnected, sendText, targetLang]
  );

  // Bring the captured photo back into the conversation context explicitly.
  const handleBringPhotoBack = useCallback(async () => {
    setPhotoMenuOpen(false);
    unlockOutputAudio();
    const src = activePhotoRef.current;
    if (!src) return;
    setStageMode('compact');
    setMessages((prev) => [
      ...prev,
      {
        id: nextId(),
        role: 'user',
        text: targetLang === 'pt' ? 'Olhando a foto de novo' : 'Looking at the photo again',
        visual: {
          id: `photo-${Date.now()}`,
          kind: 'photo',
          photoUrl: src,
          caption: result.title || copy.photoStage,
        },
      },
    ]);
    if (isConnected) {
      const b64 = await imageUrlToBase64(src, 768, 0.8);
      if (b64) {
        sendImageTurn(
          b64,
          targetLang === 'pt'
            ? 'Trouxe a foto de volta para o contexto da conversa. Pode apontar o próximo trecho interessante?'
            : 'I brought the photo back into context. Can you highlight the next useful part to study?',
          true
        );
      }
    }
  }, [copy.photoStage, isConnected, result.title, sendImageTurn, targetLang]);

  // Upload/snap a fresh follow-up photo directly into the live conversation!
  const handleAddNewPhoto = useCallback(
    async (file: File) => {
      setPhotoMenuOpen(false);
      unlockOutputAudio();
      try {
        const raw = await fileToDataUrl(file);
        const scaled = await downscaleDataUrl(raw, 1024, 0.82);
        const liveSized = await downscaleDataUrl(scaled, 768, 0.8);
        setActivePhotoSrc(scaled);
        setSpotlight(null);
        setStageMode('compact');
        setMessages((prev) => [
          ...prev,
          {
            id: nextId(),
            role: 'user',
            text: targetLang === 'pt' ? 'Enviei uma nova foto' : 'Sent a new photo',
            visual: {
              id: `newphoto-${Date.now()}`,
              kind: 'photo',
              photoUrl: scaled,
              caption: copy.snapNewPhoto,
            },
          },
        ]);
        if (isConnected) {
          sendImageTurn(
            stripDataUrl(liveSized),
            targetLang === 'pt'
              ? 'Aqui está uma nova foto em japonês. O que diz aqui? Destaque o ponto principal usando highlight_region.'
              : 'Here is a new Japanese photo. What does it say? Highlight the main part using highlight_region.',
            true
          );
        }
      } catch {
        // Ignore unreadable image
      }
    },
    [copy.snapNewPhoto, isConnected, sendImageTurn, targetLang]
  );

  const statusLabel =
    status === 'connected'
      ? copy.liveConnected
      : status === 'reconnecting'
        ? copy.liveReconnecting
        : status === 'disconnected'
          ? copy.liveDisconnected
          : copy.liveConnecting;

  const statusDot =
    status === 'connected'
      ? 'bg-success animate-pulse'
      : status === 'disconnected'
        ? 'bg-error'
        : 'bg-gYellow animate-pulse';

  const isOriginalPhoto = activePhotoSrc === imageSrc;

  return (
    <div className="absolute inset-0 z-[70] flex flex-col bg-[var(--bg)] animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 pt-safe bg-[var(--surface)] border-b border-white/[0.08] shrink-0">
        <button
          onClick={onClose}
          aria-label="Back"
          className="p-2 -ml-2 rounded-full text-secondary hover:text-[var(--text)] transition-colors"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot}`} />
          <span className="text-xs font-mono text-secondary uppercase tracking-wider truncate">{statusLabel}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isSpeaking && (
            <button
              onClick={stopSpeaking}
              className="px-3 py-1.5 text-xs font-mono text-gYellow border border-gYellow/30 bg-gYellow/10 rounded-full hover:bg-gYellow/20 transition-colors"
            >
              {copy.stopAudio}
            </button>
          )}
          {activePhotoSrc && (
            <button
              onClick={() => setStageMode((m) => (m === 'collapsed' ? 'compact' : 'collapsed'))}
              aria-label={stageMode === 'collapsed' ? copy.expandPhoto : copy.collapsePhoto}
              className={`p-2 rounded-full border transition-colors ${
                stageMode !== 'collapsed'
                  ? 'border-primary/40 bg-primary/15 text-primary'
                  : 'border-white/10 text-secondary hover:text-[var(--text)]'
              }`}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.8}
                  d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Shared Visual Stage docked at top of chat */}
      {activePhotoSrc && stageMode === 'compact' && (
        <div className="relative h-[26vh] min-h-[160px] max-h-[250px] shrink-0 border-b border-white/[0.08] bg-black">
          <VisualStage
            imageSrc={activePhotoSrc}
            regions={isOriginalPhoto ? result.regions : []}
            spotlight={spotlight}
            targetLang={targetLang}
            maxHeightClass="max-h-[250px]"
            onSelectRegion={handleSelectRegion}
            onExpand={() => setStageMode('expanded')}
          />
        </div>
      )}

      {/* Reconnect / Error banner */}
      {(status === 'disconnected' || error || micError) && (
        <div className="px-4 py-2 bg-error/10 border-b border-error/20 flex items-center justify-between gap-3 shrink-0">
          <p className="text-xs text-error truncate">{micError || error || copy.liveDisconnected}</p>
          {status === 'disconnected' && (
            <button
              onClick={() => reconnect()}
              className="px-3 py-1 rounded-full bg-primary text-onPrimary text-xs font-medium shrink-0 active:scale-95"
            >
              {copy.reconnect}
            </button>
          )}
        </div>
      )}

      {/* Messages timeline */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 no-scrollbar">
        {messages.length === 0 && !error && (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 gap-3 text-secondary">
            <div className="w-12 h-12 rounded-full border border-primary/30 flex items-center justify-center">
              <svg className="w-6 h-6 text-primary/70" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
                />
              </svg>
            </div>
            <p className="text-sm text-[var(--text)]">{copy.chatEmptyTitle}</p>
            <p className="text-xs text-secondary/70 max-w-xs">{copy.chatEmptySub}</p>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col gap-1.5 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            {/* Visual cutout or photo card inline in conversation */}
            {m.visual && m.visual.kind === 'cutout' && (
              <div className="max-w-[88%] rounded-2xl overflow-hidden bg-[var(--surface)] border border-gYellow/30 shadow-lg">
                {m.visual.croppedDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      if (m.visual?.box_2d) {
                        setSpotlight({
                          id: m.visual.id,
                          box_2d: m.visual.box_2d,
                          japanese: m.visual.japanese || '',
                          reading: m.visual.reading,
                          meaning: m.visual.meaning || '',
                          source: 'tutor',
                        });
                      }
                      setStageMode('compact');
                    }}
                    className="block w-full bg-black/90 border-b border-white/[0.08] overflow-hidden group"
                  >
                    <img
                      src={m.visual.croppedDataUrl}
                      alt={m.visual.japanese || copy.photoStage}
                      className="w-full max-h-36 object-contain mx-auto group-hover:scale-[1.02] transition-transform"
                    />
                  </button>
                )}
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    {m.visual.japanese && (
                      <p className="font-jp text-lg font-medium text-white leading-snug">{m.visual.japanese}</p>
                    )}
                    {m.visual.reading && <p className="text-xs font-mono text-gYellow">{m.visual.reading}</p>}
                    {m.visual.meaning && <p className="text-sm text-[var(--text)] mt-0.5">{m.visual.meaning}</p>}
                    {m.visual.caption && <p className="text-xs text-secondary mt-0.5">{m.visual.caption}</p>}
                  </div>
                  <div className="flex flex-col gap-1.5 shrink-0">
                    {m.visual.japanese && (
                      <button
                        type="button"
                        onClick={() => playJapaneseAudio(m.visual!.japanese!)}
                        aria-label={copy.listenJp}
                        className="p-2 rounded-full bg-primary/15 text-primary hover:bg-primary/25 active:scale-95 transition-all"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"
                          />
                        </svg>
                      </button>
                    )}
                    {m.visual.box_2d && (
                      <button
                        type="button"
                        onClick={() => {
                          setSpotlight({
                            id: m.visual!.id,
                            box_2d: m.visual!.box_2d!,
                            japanese: m.visual!.japanese || '',
                            reading: m.visual!.reading,
                            meaning: m.visual!.meaning || '',
                            source: 'tutor',
                          });
                          setStageMode('expanded');
                        }}
                        aria-label={copy.locateOnPhoto}
                        className="p-2 rounded-full bg-white/[0.06] text-secondary hover:text-gYellow active:scale-95 transition-all"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                          />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {m.visual && m.visual.kind === 'photo' && m.visual.photoUrl && (
              <button
                type="button"
                onClick={() => {
                  setActivePhotoSrc(m.visual!.photoUrl!);
                  setStageMode('expanded');
                }}
                className="max-w-[82%] rounded-2xl overflow-hidden bg-[var(--surface)] border border-white/10 shadow-lg text-left"
              >
                <img
                  src={m.visual.photoUrl}
                  alt={m.visual.caption || copy.photoStage}
                  className="w-full max-h-44 object-cover bg-black"
                />
                {m.visual.caption && (
                  <p className="px-3 py-1.5 text-xs text-secondary truncate">{m.visual.caption}</p>
                )}
              </button>
            )}

            {/* Spoken/typed text bubble */}
            {m.text && (
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-primary/15 text-primary border border-primary/15 rounded-tr-sm'
                    : 'bg-[var(--surface)] text-[var(--text)]/95 border border-white/[0.08] rounded-tl-sm'
                }`}
              >
                {m.text}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Suggestions */}
      <div className="px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar bg-[var(--surface)] border-t border-white/[0.06] shrink-0">
        {copy.suggestions.map((s) => (
          <button
            key={s}
            disabled={!isConnected}
            onClick={() => send(s)}
            className="px-3 py-1.5 rounded-full text-xs whitespace-nowrap bg-[var(--surface-variant)] text-secondary border border-white/[0.06] hover:text-primary hover:border-primary/20 disabled:opacity-40 transition-all active:scale-95"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Input bar */}
      <div className="relative p-3 pb-safe bg-[var(--surface)] shrink-0 flex items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.[0]) handleAddNewPhoto(e.target.files[0]);
            if (fileInputRef.current) fileInputRef.current.value = '';
          }}
        />

        {/* Mic button */}
        <button
          onClick={toggleMute}
          disabled={!isConnected}
          aria-label={isMuted ? 'Unmute mic' : 'Mute mic'}
          className={`w-11 h-11 rounded-full flex items-center justify-center transition-all shrink-0 disabled:opacity-30 ${
            !isMuted
              ? 'bg-error/15 text-error ring-1 ring-error/40'
              : 'bg-[var(--surface-variant)] text-secondary hover:text-primary'
          }`}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
            />
            {isMuted && <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3l18 18" />}
          </svg>
        </button>

        {/* Photo context button (bring photo back or snap follow-up) */}
        <button
          type="button"
          onClick={() => setPhotoMenuOpen((v) => !v)}
          aria-label={copy.bringPhotoBack}
          className={`w-11 h-11 rounded-full flex items-center justify-center transition-all shrink-0 ${
            photoMenuOpen
              ? 'bg-primary/20 text-primary ring-1 ring-primary/40'
              : 'bg-[var(--surface-variant)] text-secondary hover:text-primary'
          }`}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.8}
              d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
            />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </button>

        {photoMenuOpen && (
          <div className="absolute bottom-16 left-4 z-40 warm-glass rounded-2xl p-2 shadow-2xl flex flex-col gap-1 min-w-[200px] animate-fade-in">
            {activePhotoSrc && (
              <button
                type="button"
                onClick={handleBringPhotoBack}
                className="px-3 py-2.5 rounded-xl text-left text-xs text-[var(--text)] hover:bg-white/[0.08] flex items-center gap-2"
              >
                <svg className="w-4 h-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
                {copy.bringPhotoBack}
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-2.5 rounded-xl text-left text-xs text-[var(--text)] hover:bg-white/[0.08] flex items-center gap-2"
            >
              <svg className="w-4 h-4 text-gYellow" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              {copy.snapNewPhoto}
            </button>
          </div>
        )}

        <input
          type="text"
          enterKeyHint="send"
          autoComplete="off"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send(inputValue);
          }}
          placeholder={!isMuted ? copy.listeningOrType : copy.typeQuestion}
          className="flex-1 min-w-0 bg-[var(--surface-variant)] border border-white/[0.08] rounded-full px-4 py-2.5 text-base text-[var(--text)] placeholder-secondary/45 focus:outline-none focus:border-primary/40 transition-colors"
        />

        <button
          onClick={() => send(inputValue)}
          disabled={!inputValue.trim() || !isConnected}
          aria-label="Send"
          className="w-11 h-11 rounded-full bg-primary flex items-center justify-center text-onPrimary disabled:opacity-30 disabled:bg-[var(--surface-variant)] disabled:text-secondary/40 transition-all shrink-0"
        >
          <svg className="w-5 h-5 ml-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 12h14M12 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      {/* Expanded fullscreen lightbox for inspecting tiny kanji */}
      {activePhotoSrc && stageMode === 'expanded' && (
        <div className="fixed inset-0 z-[90] bg-black flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 pt-safe bg-black/80 border-b border-white/10 shrink-0">
            <span className="text-xs font-mono text-secondary uppercase tracking-wider truncate">
              {result.title || copy.photoStage}
            </span>
            <button
              type="button"
              onClick={() => setStageMode('compact')}
              aria-label={copy.collapsePhoto}
              className="p-2 rounded-full bg-white/10 text-white active:scale-95"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <VisualStage
              imageSrc={activePhotoSrc}
              regions={isOriginalPhoto ? result.regions : []}
              spotlight={spotlight}
              targetLang={targetLang}
              onSelectRegion={(reg) => {
                setStageMode('compact');
                handleSelectRegion(reg);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};

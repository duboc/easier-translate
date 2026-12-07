import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChatMessage,
  DetectedRegion,
  LiveModelChoice,
  SpotlightRegion,
  StudyCardItem,
  StudyCardKind,
  StudyPromptKind,
  StudyPromptOption,
  StudyVocab,
  TargetLang,
  TranslationResult,
  TutorVoice,
} from '../types';
import { LiveToolCall, unlockOutputAudio, useConversation } from '../hooks/useConversation';
import { VisualStage } from './VisualStage';
import { cropBoxFromImage, downscaleDataUrl, fileToDataUrl, imageUrlToBase64, stripDataUrl } from '../utils/image';
import { playJapaneseAudio } from '../utils/tts';
import { resolveStudyContext, TranslatedContextEntry } from '../utils/studyContext';
import { t } from '../utils/i18n';

interface ConversationPanelProps {
  result: TranslationResult;
  imageSrc: string | null;
  liveModel: LiveModelChoice | null;
  targetLang: TargetLang;
  voice: TutorVoice;
  initialPrompt?: { label?: string; text: string; region?: DetectedRegion } | null;
  onClose: () => void;
}

const LANG_LOCK: Record<TargetLang, string> = {
  pt: 'Brazilian Portuguese (Português do Brasil)',
  en: 'English',
};

const KIND_DOT: Record<StudyPromptKind, string> = {
  kanji: 'bg-gYellow',
  grammar: 'bg-gBlue',
  dialogue: 'bg-gGreen',
  culture: 'bg-gRed',
  quiz: 'bg-primary',
};

function describeResult(r: TranslationResult, targetLang: TargetLang): string {
  const study = resolveStudyContext(r, targetLang);
  const lines: string[] = [];
  if (r.title) lines.push(`Title: ${r.title}`);
  lines.push(`Scene: ${study.scene}`);
  if (study.register) lines.push(`Register / politeness: ${study.register}`);
  lines.push(`Format: ${r.format}`);
  if (r.rawJapanese) {
    lines.push(`Full Japanese text detected:\n${r.rawJapanese}`);
  }
  switch (r.format) {
    case 'text':
      lines.push(`Translation: ${r.text}`);
      if (r.original) lines.push(`Original JP: ${r.original}${r.reading ? ` (${r.reading})` : ''}`);
      break;
    case 'list':
      lines.push('Translated items:');
      r.items.forEach((i) =>
        lines.push(`- ${i.translation}${i.original ? ` (JP: ${i.original}${i.reading ? `, ${i.reading}` : ''})` : ''}`)
      );
      break;
    case 'keyvalue':
      lines.push('Translated fields:');
      r.pairs.forEach((p) =>
        lines.push(`- ${p.key}: ${p.value}${p.original ? ` (JP: ${p.original}${p.reading ? `, ${p.reading}` : ''})` : ''}`)
      );
      break;
    case 'table':
      lines.push(`Columns: ${r.table.headers.join(' | ')}`);
      r.table.rows.forEach((row) => lines.push(`- ${row.join(' | ')}`));
      break;
  }
  if (study.vocab.length > 0) {
    lines.push('\nKey vocabulary from this capture:');
    study.vocab.forEach((v) => {
      lines.push(
        `- ${v.japanese}${v.reading ? ` (${v.reading})` : ''}: ${v.meaning}${v.note ? ` [${v.note}]` : ''}`
      );
    });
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
  return `You are a warm, practical Japanese language tutor speaking aloud to a learner standing in front of a real-world Japanese item they just photographed.
RESPOND IN ${lang.toUpperCase()}. YOU MUST RESPOND UNMISTAKABLY IN ${lang} (except when pronouncing Japanese words or phrases as examples).

CRITICAL VOICE CHANNEL RULES:
- Never use emojis, markdown formatting, asterisks, hashtags, brackets, or bullet lists. Your voice output is streamed directly as speech.
- Keep every spoken turn concise (2 to 4 short, natural sentences), then pause and invite the learner to try or respond. Never deliver long monologues.

GROUND EVERY LESSON IN THIS CAPTURED ITEM:
${describeResult(r, targetLang)}

Always teach using the exact words, kanji, prices, politeness register, and real-world scenario from this capture. Never fall back to generic textbook sentences unrelated to this photo.

YOUR THREE VISUAL TOOLS (call them freely while speaking):
1. highlight_region(box_2d, japanese, reading, meaning, caption): ALWAYS call this when pointing out or teaching a specific kanji, word, item, or price visible in the photo. Use the detected box_2d above when matching a listed region, or estimate a tight [ymin, xmin, ymax, xmax] (0-1000) box directly from the photo. This crops and shows the cutout right in the chat.
2. show_study_card(kind, title, items): ALWAYS call this when giving a word-by-word breakdown ("breakdown"), grammar rule ("grammar"), practice dialogue ("dialogue"), or quiz wrap-up ("quiz"). Putting structured Japanese + romaji + meaning on a study card lets the learner read and replay audio cleanly while your spoken audio stays short and conversational.
3. show_photo(caption, box_2d?): Call this to bring the full captured photo back into the conversation stream for overview or comparison.

TEACHING MODES:
- Kanji / breakdown: highlight the kanji on the photo, show its components/reading/meaning on a study card, and say one memorable hook out loud.
- Practice dialogue: act out the real situation of this photo one short line at a time, give the learner a prompt to answer back, and gently correct pronunciation or politeness.
- Quiz: ask one short question at a time based on the words in this photo, wait for the learner's answer, and celebrate or explain warmly.`;
}

function normalizeBox(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((v) => Math.max(0, Math.min(1000, Math.round(Number(v) || 0))));
  if (nums[2] <= nums[0] || nums[3] <= nums[1]) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

const VALID_STUDY_CARD_KINDS = new Set<StudyCardKind>(['breakdown', 'grammar', 'dialogue', 'quiz']);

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
  const studyContext = useMemo(() => resolveStudyContext(result, targetLang), [result, targetLang]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [activePhotoSrc, setActivePhotoSrc] = useState<string | null>(imageSrc);
  const [stageMode, setStageMode] = useState<'compact' | 'collapsed' | 'expanded'>(imageSrc ? 'compact' : 'collapsed');
  const [showContextDrawer, setShowContextDrawer] = useState(false);
  const [spotlight, setSpotlight] = useState<SpotlightRegion | null>(null);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [usedPromptLabels, setUsedPromptLabels] = useState<string[]>([]);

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

  // Handle Live agent visual tools: kanji cutouts, full photo references, and structured study cards.
  const handleToolCall = useCallback(
    async (call: LiveToolCall) => {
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
        return;
      }

      if (call.name === 'show_study_card') {
        const rawKind = String(call.args.kind || 'breakdown') as StudyCardKind;
        const studyKind: StudyCardKind = VALID_STUDY_CARD_KINDS.has(rawKind) ? rawKind : 'breakdown';
        const studyTitle = String(call.args.title || '').trim();
        const rawItems = Array.isArray(call.args.items) ? call.args.items : [];
        const studyItems: StudyCardItem[] = rawItems
          .filter((it: any) => it && (it.japanese || it.meaning))
          .slice(0, 8)
          .map((it: any) => ({
            japanese: String(it.japanese || '').trim(),
            ...(it.reading ? { reading: String(it.reading).trim() } : {}),
            meaning: String(it.meaning || '').trim(),
            ...(it.note ? { note: String(it.note).trim() } : {}),
          }));
        if (studyItems.length === 0) return;

        setMessages((prev) => [
          ...prev,
          {
            id: nextId(),
            role: 'model',
            text: '',
            visual: {
              id: call.id,
              kind: 'study',
              studyKind,
              studyTitle,
              studyItems,
            },
          },
        ]);
      }
    },
    [copy.photoStage]
  );

  useEffect(() => {
    setOnToolCall((call) => {
      handleToolCall(call).catch(() => {});
    });
  }, [setOnToolCall, handleToolCall]);

  // Connect once on mount, seeding the captured photo into the Live session.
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
              text: initialPrompt.label || initialPrompt.text,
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
          setMessages((prev) => [
            ...prev,
            { id: nextId(), role: 'user', text: initialPrompt.label || initialPrompt.text },
          ]);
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
    (promptText: string, displayLabel?: string) => {
      unlockOutputAudio();
      const trimmed = promptText.trim();
      if (!trimmed || !isConnected) return;
      setMessages((prev) => [...prev, { id: nextId(), role: 'user', text: displayLabel || trimmed }]);
      sendText(trimmed);
      setInputValue('');
    },
    [isConnected, sendText]
  );

  const handleSelectStudyPrompt = useCallback(
    (opt: StudyPromptOption) => {
      setShowContextDrawer(false);
      setUsedPromptLabels((prev) => (prev.includes(opt.label) ? prev : [...prev, opt.label]));
      send(opt.prompt, opt.label);
    },
    [send]
  );

  // User taps a key vocabulary chip -> spotlight on photo (if matched) + ask tutor to teach it.
  const handleSelectVocab = useCallback(
    async (vocab: StudyVocab) => {
      unlockOutputAudio();
      setShowContextDrawer(false);
      const matched = (result.regions || []).find(
        (r) => r.japanese === vocab.japanese || r.japanese.includes(vocab.japanese) || vocab.japanese.includes(r.japanese)
      );
      if (matched) {
        setSpotlight({
          id: matched.id,
          box_2d: matched.box_2d,
          japanese: matched.japanese,
          reading: matched.reading || vocab.reading,
          meaning: matched.translation || vocab.meaning,
          source: 'user',
        });
        setStageMode('compact');
      }
      if (!isConnected) return;

      const label =
        targetLang === 'pt'
          ? `Ensine "${vocab.japanese}" (${vocab.meaning})`
          : `Teach "${vocab.japanese}" (${vocab.meaning})`;
      const prompt =
        targetLang === 'pt'
          ? `Me ensine "${vocab.japanese}" (${vocab.meaning}) que aparece nesta captura. ${matched ? `Destaque na foto em box_2d [${matched.box_2d.join(', ')}] com highlight_region e ` : ''}mostre no show_study_card a leitura, os kanjis e um exemplo curto de como usar na prática.`
          : `Teach me "${vocab.japanese}" (${vocab.meaning}) from this capture. ${matched ? `Highlight it on the photo at box_2d [${matched.box_2d.join(', ')}] with highlight_region and ` : ''}show its reading, kanji breakdown, and a practical example in show_study_card.`;

      const croppedDataUrl =
        matched && activePhotoRef.current ? (await cropBoxFromImage(activePhotoRef.current, matched.box_2d)) || undefined : undefined;

      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          role: 'user',
          text: label,
          ...(croppedDataUrl && matched
            ? {
                visual: {
                  id: `vocab-${Date.now()}`,
                  kind: 'cutout',
                  box_2d: matched.box_2d,
                  croppedDataUrl,
                  japanese: vocab.japanese,
                  reading: vocab.reading,
                  meaning: vocab.meaning,
                },
              }
            : {}),
        },
      ]);
      sendText(prompt);
    },
    [isConnected, result.regions, sendText, targetLang]
  );

  // User taps one of the translated entries in the Context Drawer.
  const handleSelectContextEntry = useCallback(
    async (entry: TranslatedContextEntry) => {
      unlockOutputAudio();
      setShowContextDrawer(false);
      if (entry.region) {
        setSpotlight({
          id: entry.region.id,
          box_2d: entry.region.box_2d,
          japanese: entry.region.japanese,
          reading: entry.region.reading,
          meaning: entry.region.translation,
          source: 'user',
        });
        setStageMode('compact');
      }
      if (!isConnected) return;

      const display = entry.japanese ? `${entry.japanese} · ${entry.label}` : entry.label;
      const prompt =
        targetLang === 'pt'
          ? `Vamos focar neste item traduzido: "${entry.label}"${entry.japanese ? ` (em japonês: "${entry.japanese}")` : ''}. ${entry.region ? `Destaque em box_2d [${entry.region.box_2d.join(', ')}] com highlight_region. ` : ''}Explique como pronunciar, o vocabulário útil e como eu falaria isso em uma frase curta no Japão, usando show_study_card.`
          : `Let's focus on this translated item: "${entry.label}"${entry.japanese ? ` (Japanese: "${entry.japanese}")` : ''}. ${entry.region ? `Highlight it at box_2d [${entry.region.box_2d.join(', ')}] with highlight_region. ` : ''}Explain pronunciation, useful words, and a short natural phrase I can say in Japan using show_study_card.`;

      send(prompt, display);
    },
    [isConnected, send, targetLang]
  );

  // User taps a detected Japanese box directly on the photo stage.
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
          ? `Explique esta parte da foto: "${region.japanese}" (em box_2d [${region.box_2d.join(', ')}]). Quebre os kanjis e pronúncia no show_study_card e dê uma explicação curta falada.`
          : `Explain this part of the photo: "${region.japanese}" (at box_2d [${region.box_2d.join(', ')}]). Show the kanji breakdown and pronunciation in show_study_card and explain briefly aloud.`;

      const croppedDataUrl = activePhotoRef.current
        ? (await cropBoxFromImage(activePhotoRef.current, region.box_2d)) || undefined
        : undefined;

      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          role: 'user',
          text: targetLang === 'pt' ? `Explique "${region.japanese}"` : `Explain "${region.japanese}"`,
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
            ? 'Trouxe a foto de volta para o contexto da conversa. Pode apontar o próximo trecho interessante com highlight_region?'
            : 'I brought the photo back into context. Can you highlight the next useful part to study with highlight_region?',
          true
        );
      }
    }
  }, [copy.photoStage, isConnected, result.title, sendImageTurn, targetLang]);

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

  // Order prompts so unexplored educational tracks appear first in the bottom rail.
  const orderedPrompts = useMemo(() => {
    const unused = studyContext.prompts.filter((p) => !usedPromptLabels.includes(p.label));
    const used = studyContext.prompts.filter((p) => usedPromptLabels.includes(p.label));
    return [...unused, ...used];
  }, [studyContext.prompts, usedPromptLabels]);

  return (
    <div className="absolute inset-0 z-[70] flex flex-col bg-[var(--bg)] animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 pt-safe bg-[var(--surface)] border-b border-white/[0.08] shrink-0 gap-2">
        <button
          onClick={onClose}
          aria-label="Back"
          className="p-2 -ml-2 rounded-full text-secondary hover:text-[var(--text)] transition-colors shrink-0"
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
              className="px-2.5 py-1.5 text-xs font-mono text-gYellow border border-gYellow/30 bg-gYellow/10 rounded-full hover:bg-gYellow/20 transition-colors"
            >
              {copy.stopAudio}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowContextDrawer((v) => !v)}
            className={`px-2.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
              showContextDrawer
                ? 'border-primary/50 bg-primary/15 text-primary'
                : 'border-white/10 text-secondary hover:text-[var(--text)]'
            }`}
          >
            {copy.contextBtn}
          </button>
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
        <div className="relative h-[24vh] min-h-[150px] max-h-[230px] shrink-0 border-b border-white/[0.08] bg-black">
          <VisualStage
            imageSrc={activePhotoSrc}
            regions={isOriginalPhoto ? result.regions : []}
            spotlight={spotlight}
            targetLang={targetLang}
            maxHeightClass="max-h-[230px]"
            onSelectRegion={handleSelectRegion}
            onExpand={() => setStageMode('expanded')}
          />
        </div>
      )}

      {/* Collapsible Translated Item & Vocab Context Drawer */}
      {showContextDrawer && (
        <div className="max-h-[38vh] overflow-y-auto no-scrollbar bg-[var(--surface)] border-b border-white/[0.1] px-4 py-3 space-y-3 shrink-0 animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono text-primary uppercase tracking-wider">
                {studyContext.scene}
              </span>
              {studyContext.register && (
                <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] text-secondary">
                  {studyContext.register}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowContextDrawer(false)}
              className="text-secondary hover:text-[var(--text)] p-1"
              aria-label="Close context"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {studyContext.vocab.length > 0 && (
            <div>
              <p className="text-[10px] font-mono text-secondary uppercase tracking-widest mb-1.5">
                {copy.contextVocab}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {studyContext.vocab.map((v) => (
                  <button
                    key={v.japanese}
                    type="button"
                    disabled={!isConnected}
                    onClick={() => handleSelectVocab(v)}
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-variant)] border border-white/[0.08] hover:border-gYellow/40 text-left disabled:opacity-50 transition-all active:scale-95"
                  >
                    <span className="font-jp text-xs text-white font-medium">{v.japanese}</span>
                    {v.reading && <span className="text-[10px] font-mono text-gYellow ml-1.5">{v.reading}</span>}
                    <span className="text-[11px] text-secondary ml-1.5">{v.meaning}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {studyContext.entries.length > 0 && (
            <div>
              <p className="text-[10px] font-mono text-secondary uppercase tracking-widest mb-1.5">
                {copy.contextItems}
              </p>
              <div className="flex flex-col gap-1.5">
                {studyContext.entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]"
                  >
                    <button
                      type="button"
                      disabled={!isConnected}
                      onClick={() => handleSelectContextEntry(entry)}
                      className="flex-1 min-w-0 text-left disabled:opacity-50"
                    >
                      <p className="text-xs text-[var(--text)] leading-snug line-clamp-2">{entry.label}</p>
                      {entry.japanese && (
                        <p className="font-jp text-[11px] text-secondary truncate mt-0.5">
                          {entry.japanese}
                          {entry.reading && <span className="font-mono text-primary/80 ml-1.5">{entry.reading}</span>}
                        </p>
                      )}
                    </button>
                    {entry.japanese && (
                      <button
                        type="button"
                        onClick={() => playJapaneseAudio(entry.japanese!)}
                        aria-label={copy.listenJp}
                        className="p-1.5 rounded-full bg-white/[0.06] text-secondary hover:text-primary shrink-0"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"
                          />
                        </svg>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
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
        {/* Context-grounded Study Starter Card when chat begins */}
        {messages.length === 0 && !error && (
          <div className="max-w-lg mx-auto py-2 space-y-4">
            <div className="rounded-2xl bg-[var(--surface)] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-mono text-primary uppercase tracking-wider">
                  {studyContext.scene}
                </span>
                {studyContext.register && (
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-mono text-secondary">
                    {studyContext.register}
                  </span>
                )}
              </div>

              <div>
                <p className="text-sm font-medium text-[var(--text)]">
                  {result.title || copy.chatEmptyTitle}
                </p>
                <p className="text-xs text-secondary/80 mt-0.5">{copy.chatEmptySub}</p>
              </div>

              {/* Key vocab chips directly from this capture */}
              {studyContext.vocab.length > 0 && (
                <div className="pt-1">
                  <p className="text-[10px] font-mono text-secondary uppercase tracking-widest mb-1.5">
                    {copy.contextVocab}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {studyContext.vocab.slice(0, 5).map((v) => (
                      <button
                        key={v.japanese}
                        type="button"
                        disabled={!isConnected}
                        onClick={() => handleSelectVocab(v)}
                        className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-variant)] border border-white/[0.08] hover:border-gYellow/45 text-left disabled:opacity-45 transition-all active:scale-95"
                      >
                        <span className="font-jp text-xs text-white font-medium">{v.japanese}</span>
                        {v.reading && <span className="text-[10px] font-mono text-gYellow ml-1.5">{v.reading}</span>}
                        <span className="text-[11px] text-secondary ml-1.5">{v.meaning}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Context-tailored educational options */}
              <div className="pt-1">
                <p className="text-[10px] font-mono text-secondary uppercase tracking-widest mb-1.5">
                  {copy.studyPaths}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {studyContext.prompts.slice(0, 4).map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={!isConnected}
                      onClick={() => handleSelectStudyPrompt(opt)}
                      className="px-3 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] hover:border-primary/35 text-left disabled:opacity-40 transition-all active:scale-[0.98]"
                    >
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${KIND_DOT[opt.kind]}`} />
                        <span className="text-[10px] font-mono uppercase tracking-wider text-secondary">
                          {copy.promptKinds[opt.kind]}
                        </span>
                      </div>
                      <p className="text-xs font-medium text-[var(--text)] leading-snug">{opt.label}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col gap-1.5 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            {/* Visual kanji cutout card */}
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

            {/* Structured Japanese Study Card from tutor tool call */}
            {m.visual && m.visual.kind === 'study' && m.visual.studyItems && (
              <div className="w-full max-w-[92%] rounded-2xl overflow-hidden bg-[var(--surface)] border border-primary/25 shadow-lg">
                <div className="px-3.5 py-2 bg-primary/10 border-b border-white/[0.06] flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-primary uppercase tracking-widest">
                    {copy.studyCardKinds[m.visual.studyKind || 'breakdown']}
                  </span>
                  {m.visual.studyTitle && (
                    <span className="text-xs text-[var(--text)] font-medium truncate">{m.visual.studyTitle}</span>
                  )}
                </div>
                <ul className="divide-y divide-white/[0.06]">
                  {m.visual.studyItems.map((item, idx) => (
                    <li key={idx} className="px-3.5 py-2.5 flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          {item.japanese && (
                            <span className="font-jp text-base font-medium text-white">{item.japanese}</span>
                          )}
                          {item.reading && (
                            <span className="font-mono text-xs text-gYellow">{item.reading}</span>
                          )}
                        </div>
                        <p className="text-sm text-[var(--text)]/95 mt-0.5">{item.meaning}</p>
                        {item.note && <p className="text-xs text-secondary mt-0.5">{item.note}</p>}
                      </div>
                      {item.japanese && (
                        <button
                          type="button"
                          onClick={() => playJapaneseAudio(item.japanese)}
                          aria-label={copy.listenJp}
                          className="p-1.5 rounded-full bg-white/[0.06] text-secondary hover:text-primary shrink-0 active:scale-95 transition-all"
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
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Full photo reference card */}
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

      {/* Context-aware educational rail */}
      <div className="px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar bg-[var(--surface)] border-t border-white/[0.06] shrink-0">
        {orderedPrompts.map((opt) => {
          const explored = usedPromptLabels.includes(opt.label);
          return (
            <button
              key={opt.label}
              disabled={!isConnected}
              onClick={() => handleSelectStudyPrompt(opt)}
              className={`px-3 py-1.5 rounded-full text-xs whitespace-nowrap border transition-all active:scale-95 disabled:opacity-40 flex items-center gap-1.5 ${
                explored
                  ? 'bg-white/[0.02] text-secondary/60 border-white/[0.05]'
                  : 'bg-[var(--surface-variant)] text-[var(--text)]/90 border-white/[0.08] hover:border-primary/35 hover:text-primary'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${KIND_DOT[opt.kind]}`} />
              <span>{opt.label}</span>
            </button>
          );
        })}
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

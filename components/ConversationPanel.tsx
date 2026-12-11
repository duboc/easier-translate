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
import { VoiceWaveform } from './VoiceWaveform';
import { cropBoxFromImage, downscaleDataUrl, fileToDataUrl, imageUrlToBase64, stripDataUrl } from '../utils/image';
import { playJapaneseAudio } from '../utils/tts';
import { resolveStudyContext, TranslatedContextEntry } from '../utils/studyContext';
import { triggerIapReload, tryPopupSessionRefresh } from '../services/iapSession';
import { t } from '../utils/i18n';

interface ConversationPanelProps {
  activeId?: string | null;
  result: TranslationResult;
  imageSrc: string | null;
  liveModel: LiveModelChoice | null;
  targetLang: TargetLang;
  voice: TutorVoice;
  sessionExpired?: boolean;
  initialPrompt?: { label?: string; text: string; region?: DetectedRegion } | null;
  onClose: () => void;
}

const LANG_LOCK: Record<TargetLang, string> = {
  pt: 'Brazilian Portuguese (Português do Brasil)',
  en: 'English',
};

const KIND_DOT: Record<StudyPromptKind, string> = {
  kanji: 'bg-stamp',
  grammar: 'bg-primary',
  dialogue: 'bg-success',
  culture: 'bg-error',
  quiz: 'bg-primary',
};

function formatIndex(i: number): string {
  return String(i + 1).padStart(2, '0');
}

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
  activeId,
  result,
  imageSrc,
  liveModel,
  targetLang,
  voice,
  sessionExpired: globalSessionExpired = false,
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
  const [playingJp, setPlayingJp] = useState<string | null>(null);
  const [isRefreshingSession, setIsRefreshingSession] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activePhotoRef = useRef<string | null>(imageSrc);
  const idRef = useRef(0);
  const startedRef = useRef(false);

  useEffect(() => {
    activePhotoRef.current = activePhotoSrc;
  }, [activePhotoSrc]);

  // Escape closes overlays cleanly for desktop keyboard ergonomics.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (stageMode === 'expanded') setStageMode('compact');
      else if (photoMenuOpen) setPhotoMenuOpen(false);
      else if (showContextDrawer) setShowContextDrawer(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stageMode, photoMenuOpen, showContextDrawer]);

  const {
    status,
    isConnected,
    isSpeaking,
    isThinking,
    isMuted,
    micError,
    error,
    sessionExpired: hookSessionExpired,
    connect,
    reconnect,
    disconnect,
    toggleMute,
    sendText,
    sendImageTurn,
    stopSpeaking,
    getOutputLevel,
    getMicLevel,
    setOnTranscript,
    setOnToolCall,
  } = useConversation();

  const nextId = () => `m${idRef.current++}`;

  const handlePlayJp = useCallback(async (jp: string) => {
    setPlayingJp(jp);
    try {
      await playJapaneseAudio(jp);
    } finally {
      setTimeout(() => setPlayingJp((cur) => (cur === jp ? null : cur)), 900);
    }
  }, []);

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
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, isThinking]);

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
        matched && activePhotoRef.current
          ? (await cropBoxFromImage(activePhotoRef.current, matched.box_2d)) || undefined
          : undefined;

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

  const isSessionExpired = hookSessionExpired || globalSessionExpired;

  const handleReconnectSession = useCallback(async () => {
    setIsRefreshingSession(true);
    try {
      const refreshed = await tryPopupSessionRefresh();
      if (refreshed) {
        await reconnect();
        return;
      }
      triggerIapReload({
        force: true,
        pendingState: { kind: 'view', activeId: activeId ?? null, openChat: true },
      });
    } finally {
      setIsRefreshingSession(false);
    }
  }, [activeId, reconnect]);

  const livePresenceLabel =
    status === 'disconnected'
      ? copy.liveDisconnected
      : status === 'reconnecting'
        ? copy.liveReconnecting
        : status !== 'connected'
          ? copy.liveConnecting
          : isSpeaking
            ? copy.liveSpeaking
            : !isMuted
              ? copy.liveListening
              : isThinking
                ? copy.liveThinking
                : copy.liveConnected;

  const statusDot =
    status === 'disconnected'
      ? 'bg-error'
      : status !== 'connected'
        ? 'bg-stamp animate-pulse'
        : isSpeaking
          ? 'bg-primary animate-pulse'
          : !isMuted
            ? 'bg-error animate-pulse'
            : 'bg-success';

  const isOriginalPhoto = activePhotoSrc === imageSrc;

  const orderedPrompts = useMemo(() => {
    const unused = studyContext.prompts.filter((p) => !usedPromptLabels.includes(p.label));
    const used = studyContext.prompts.filter((p) => usedPromptLabels.includes(p.label));
    return [...unused, ...used];
  }, [studyContext.prompts, usedPromptLabels]);

  // Shared context ledger block (used both in desktop left rail & mobile collapsible drawer)
  const renderContextLedger = (compact = false) => (
    <div className={compact ? 'space-y-4' : 'space-y-5'}>
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h3 className="font-display text-base font-medium text-ink tracking-[-0.015em]">
          {studyContext.scene}
        </h3>
        {studyContext.register && (
          <span className="px-2.5 py-0.5 rounded-full bg-surface-high text-xs text-secondary">
            {studyContext.register}
          </span>
        )}
      </div>

      {studyContext.vocab.length > 0 && (
        <div>
          <p className="text-xs font-medium text-secondary mb-2">{copy.contextVocab}</p>
          <div className="flex flex-wrap gap-2">
            {studyContext.vocab.map((v) => (
              <button
                key={v.japanese}
                type="button"
                disabled={!isConnected}
                onClick={() => handleSelectVocab(v)}
                className="px-3 py-1.5 rounded-full bg-surface-high hover:bg-surface-highest text-left disabled:opacity-45 gm3-pill flex items-baseline gap-1.5"
              >
                <span className="font-jp text-sm text-ink font-medium">{v.japanese}</span>
                {v.reading && <span className="font-mono text-xs text-stamp">{v.reading}</span>}
                <span className="text-xs text-secondary">{v.meaning}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {studyContext.entries.length > 0 && (
        <div>
          <p className="text-xs font-medium text-secondary mb-2">{copy.contextItems}</p>
          <div className="divide-y divide-outline-variant border-t border-b border-outline-variant">
            {studyContext.entries.map((entry, idx) => (
              <div key={entry.id} className="py-2.5 flex items-center justify-between gap-2.5">
                <button
                  type="button"
                  disabled={!isConnected}
                  onClick={() => handleSelectContextEntry(entry)}
                  className="flex-1 min-w-0 flex items-start gap-2.5 text-left hover:text-primary transition-colors disabled:opacity-45"
                >
                  <span className="font-mono text-xs text-secondary-dim tabular-nums pt-0.5 shrink-0">
                    {formatIndex(idx)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm text-ink leading-snug line-clamp-2">{entry.label}</p>
                    {entry.japanese && (
                      <p className="font-jp text-xs text-secondary truncate mt-0.5">
                        {entry.japanese}
                        {entry.reading && <span className="font-mono text-stamp ml-2">{entry.reading}</span>}
                      </p>
                    )}
                  </div>
                </button>
                {entry.japanese && (
                  <button
                    type="button"
                    onClick={() => handlePlayJp(entry.japanese!)}
                    aria-label={copy.listenJp}
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 gm3-pill ${
                      playingJp === entry.japanese
                        ? 'bg-primary text-onPrimary'
                        : 'bg-surface-high text-secondary hover:text-ink'
                    }`}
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
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="absolute inset-0 z-[70] flex flex-col bg-canvas text-ink animate-fade-in">
      {/* Safe-area header wrapper + constant 56px inner bar (never crushes on notched iPhones) */}
      <header className="pt-safe bg-surface-low border-b border-outline-variant shrink-0">
        <div className="h-14 px-3 sm:px-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="w-10 h-10 -ml-1 rounded-full text-secondary hover:text-ink hover:bg-surface-high flex items-center justify-center shrink-0 gm3-pill"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              {isSpeaking || !isMuted ? (
                <VoiceWaveform
                  active={isSpeaking || !isMuted}
                  getLevel={isSpeaking ? getOutputLevel : getMicLevel}
                  tone={isSpeaking ? 'primary' : 'error'}
                />
              ) : (
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${statusDot}`} />
              )}
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink truncate leading-tight">
                  {result.title || studyContext.scene}
                </p>
                <p className="text-xs text-secondary truncate leading-tight">{livePresenceLabel}</p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isSpeaking && (
              <button
                type="button"
                onClick={stopSpeaking}
                className="h-9 px-3.5 text-xs font-medium text-on-stamp-container bg-stamp-container hover:bg-stamp/25 gm3-pill"
              >
                {copy.stopAudio}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowContextDrawer((v) => !v)}
              className={`lg:hidden h-9 px-3.5 text-xs font-medium gm3-pill ${
                showContextDrawer
                  ? 'bg-primary-container text-on-primary-container'
                  : 'bg-surface-high text-secondary hover:text-ink'
              }`}
            >
              {copy.contextBtn}
            </button>
            {activePhotoSrc && (
              <button
                type="button"
                onClick={() => setStageMode((m) => (m === 'collapsed' ? 'compact' : 'collapsed'))}
                aria-label={stageMode === 'collapsed' ? copy.expandPhoto : copy.collapsePhoto}
                className={`lg:hidden w-9 h-9 rounded-full flex items-center justify-center gm3-pill ${
                  stageMode !== 'collapsed'
                    ? 'bg-primary-container text-on-primary-container'
                    : 'bg-surface-high text-secondary hover:text-ink'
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
      </header>

      {/* Main immersive body: Desktop Split Studio / Mobile Stacked */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[minmax(360px,43%)_1fr]">
        {/* Desktop Left Column: Persistent Interactive Photo Map + Synchronized Field Notes */}
        <aside className="hidden lg:flex flex-col min-w-0 min-h-0 border-r border-outline-variant bg-surface-low">
          {activePhotoSrc && (
            <div className="h-[52%] min-h-[260px] border-b border-outline-variant bg-canvas shrink-0">
              <VisualStage
                imageSrc={activePhotoSrc}
                regions={isOriginalPhoto ? result.regions : []}
                spotlight={spotlight}
                targetLang={targetLang}
                onSelectRegion={handleSelectRegion}
                onExpand={() => setStageMode('expanded')}
              />
            </div>
          )}
          <div className="flex-1 overflow-y-auto no-scrollbar p-5">
            {renderContextLedger(false)}
          </div>
        </aside>

        {/* Right Column (or full mobile column): Living Tutor Stream with smooth opacity wash */}
        <div className="relative flex-1 min-w-0 min-h-0 flex flex-col tutor-ambient-wash">
          <div
            aria-hidden="true"
            className={`absolute inset-0 pointer-events-none tutor-speaking-wash transition-opacity duration-500 ${
              isSpeaking ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Mobile Docked Photo Stage (max-h-full fits cleanly inside 27vh without clipping) */}
          {activePhotoSrc && stageMode === 'compact' && (
            <div className="lg:hidden relative z-10 h-[27vh] min-h-[164px] max-h-[248px] shrink-0 border-b border-outline-variant bg-canvas">
              <VisualStage
                imageSrc={activePhotoSrc}
                regions={isOriginalPhoto ? result.regions : []}
                spotlight={spotlight}
                targetLang={targetLang}
                onSelectRegion={handleSelectRegion}
                onExpand={() => setStageMode('expanded')}
              />
            </div>
          )}

          {/* Mobile Collapsible Translated Context Drawer */}
          {showContextDrawer && (
            <div className="lg:hidden relative z-10 max-h-[42vh] overflow-y-auto no-scrollbar bg-surface-low border-b border-outline-variant px-4 py-4 shrink-0 animate-fade-in">
              {renderContextLedger(true)}
            </div>
          )}

          {/* Reconnect / Session / Error Alert Strip */}
          {(isSessionExpired || status === 'disconnected' || error || micError) && (
            <div className="relative z-10 px-4 py-2.5 bg-error-container/80 border-b border-error/25 flex items-center justify-between gap-3 shrink-0">
              <p className="text-xs text-error truncate">
                {isSessionExpired
                  ? isRefreshingSession
                    ? copy.refreshingSession
                    : copy.sessionExpiredBody
                  : micError || error || copy.liveDisconnected}
              </p>
              {isSessionExpired ? (
                <button
                  type="button"
                  disabled={isRefreshingSession}
                  onClick={handleReconnectSession}
                  className="h-8 px-3.5 bg-primary text-onPrimary text-xs font-semibold shrink-0 disabled:opacity-50 gm3-pill"
                >
                  {copy.reconnectSession}
                </button>
              ) : (
                status === 'disconnected' && (
                  <button
                    type="button"
                    onClick={() => reconnect()}
                    className="h-8 px-3.5 bg-primary text-onPrimary text-xs font-semibold shrink-0 gm3-pill"
                  >
                    {copy.reconnect}
                  </button>
                )
              )}
            </div>
          )}

          {/* Conversation Stream */}
          <div ref={scrollRef} className="relative z-10 flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5 no-scrollbar">
            {/* Editorial Study Launcher when conversation starts */}
            {messages.length === 0 && !error && (
              <div className="max-w-xl mx-auto py-2 space-y-6 animate-card-enter">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                      <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                      {studyContext.scene}
                    </span>
                    {studyContext.register && (
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-high text-xs text-secondary">
                        {studyContext.register}
                      </span>
                    )}
                  </div>
                  <h2 className="font-display text-2xl sm:text-[28px] font-medium text-ink tracking-[-0.02em] leading-tight">
                    {result.title || copy.chatEmptyTitle}
                  </h2>
                  <p className="text-sm text-secondary leading-relaxed max-w-[60ch]">{copy.chatEmptySub}</p>
                </div>

                {/* Key Vocabulary Chips (Mobile primary access; desktop also mirrors in left rail) */}
                {studyContext.vocab.length > 0 && (
                  <div className="space-y-2.5 lg:hidden">
                    <p className="text-xs font-medium text-secondary">{copy.contextVocab}</p>
                    <div className="flex flex-wrap gap-2">
                      {studyContext.vocab.slice(0, 5).map((v) => (
                        <button
                          key={v.japanese}
                          type="button"
                          disabled={!isConnected}
                          onClick={() => handleSelectVocab(v)}
                          className="px-3 py-2 rounded-full bg-surface-high hover:bg-surface-highest text-left disabled:opacity-45 gm3-pill flex items-baseline gap-2"
                        >
                          <span className="font-jp text-sm text-ink font-medium">{v.japanese}</span>
                          {v.reading && <span className="font-mono text-xs text-stamp">{v.reading}</span>}
                          <span className="text-xs text-secondary">{v.meaning}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Open-canvas hairline ledger of tailored study paths (anti-card-soup!) */}
                <div className="space-y-2">
                  <p className="text-xs font-medium text-secondary">{copy.studyPaths}</p>
                  <div className="divide-y divide-outline-variant border-t border-b border-outline-variant">
                    {studyContext.prompts.slice(0, 5).map((opt, idx) => (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={!isConnected}
                        onClick={() => handleSelectStudyPrompt(opt)}
                        className="w-full py-3.5 px-2 -mx-2 rounded-xl hover:bg-surface/80 flex items-center justify-between gap-3 text-left disabled:opacity-40 transition-colors group"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <span className="font-mono text-xs text-secondary-dim tabular-nums pt-0.5 shrink-0">
                            {formatIndex(idx)}
                          </span>
                          <div className="min-w-0">
                            <p className="text-[15px] font-medium text-ink group-hover:text-primary transition-colors leading-snug">
                              {opt.label}
                            </p>
                            <p className="text-xs text-secondary flex items-center gap-1.5 mt-0.5">
                              <span className={`w-1.5 h-1.5 rounded-full ${KIND_DOT[opt.kind]}`} />
                              {copy.promptKinds[opt.kind]}
                            </p>
                          </div>
                        </div>
                        <svg
                          className="w-4 h-4 text-secondary group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Message & Visual Artifact Stream */}
            <div className="max-w-2xl mx-auto space-y-4">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col gap-2 animate-card-enter ${
                    m.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  {/* 1. Collectible Kanji Cutout Card */}
                  {m.visual && m.visual.kind === 'cutout' && (
                    <article className="w-full max-w-[380px] rounded-[20px] overflow-hidden bg-surface border border-outline-variant">
                      {m.visual.croppedDataUrl && (
                        <div className="relative bg-canvas border-b border-outline-variant">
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
                              setStageMode('expanded');
                            }}
                            aria-label={copy.locateOnPhoto}
                            className="block w-full overflow-hidden group"
                          >
                            <img
                              src={m.visual.croppedDataUrl}
                              alt={m.visual.japanese || copy.photoStage}
                              className="w-full max-h-40 object-contain mx-auto group-hover:scale-[1.02] transition-transform duration-300"
                            />
                          </button>
                          {m.visual.box_2d && (
                            <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-surface-low/95 border border-outline-variant font-mono text-xs text-secondary tabular-nums pointer-events-none">
                              {copy.locateOnPhoto}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          {m.visual.japanese && (
                            <p className="font-jp-serif text-2xl font-medium text-ink leading-snug">
                              {m.visual.japanese}
                            </p>
                          )}
                          {m.visual.reading && (
                            <p className="font-mono text-xs text-stamp mt-0.5">{m.visual.reading}</p>
                          )}
                          {m.visual.meaning && (
                            <p className="text-sm text-ink/95 mt-1 leading-snug">{m.visual.meaning}</p>
                          )}
                          {m.visual.caption && (
                            <p className="text-xs text-secondary mt-1">{m.visual.caption}</p>
                          )}
                        </div>

                        {m.visual.japanese && (
                          <button
                            type="button"
                            onClick={() => handlePlayJp(m.visual!.japanese!)}
                            aria-label={copy.listenJp}
                            className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 gm3-pill ${
                              playingJp === m.visual.japanese
                                ? 'bg-primary text-onPrimary'
                                : 'bg-surface-high text-primary hover:bg-surface-highest'
                            }`}
                          >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
                    </article>
                  )}

                  {/* 2. Editorial Structured Study Card (Breakdown, Grammar, Dialogue, Quiz) */}
                  {m.visual && m.visual.kind === 'study' && m.visual.studyItems && (
                    <article className="w-full max-w-[520px] rounded-[20px] overflow-hidden bg-surface border border-outline-variant">
                      <div className="px-4 py-3 bg-surface-high/70 border-b border-outline-variant flex items-baseline justify-between gap-3 flex-wrap">
                        <h3 className="font-display text-lg font-medium text-ink tracking-[-0.015em]">
                          {m.visual.studyTitle || copy.studyCardKinds[m.visual.studyKind || 'breakdown']}
                        </h3>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                          <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                          {copy.studyCardKinds[m.visual.studyKind || 'breakdown']}
                        </span>
                      </div>

                      <ul className="divide-y divide-outline-variant">
                        {m.visual.studyItems.map((item, idx) => {
                          const isDialogue = m.visual?.studyKind === 'dialogue';
                          const speakerTag = isDialogue
                            ? idx % 2 === 0
                              ? copy.tutorLine
                              : copy.yourTurn
                            : null;
                          return (
                            <li key={idx} className="px-4 py-3 flex items-start justify-between gap-3">
                              <div className="flex items-start gap-3 min-w-0">
                                <span className="font-mono text-xs text-secondary-dim tabular-nums pt-1 shrink-0">
                                  {formatIndex(idx)}
                                </span>
                                <div className="min-w-0">
                                  {speakerTag && (
                                    <span
                                      className={`inline-block mb-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                                        idx % 2 === 0
                                          ? 'bg-surface-high text-secondary'
                                          : 'bg-primary-container text-on-primary-container'
                                      }`}
                                    >
                                      {speakerTag}
                                    </span>
                                  )}
                                  <div className="flex items-baseline gap-2.5 flex-wrap">
                                    {item.japanese && (
                                      <span className="font-jp text-[17px] font-medium text-ink">
                                        {item.japanese}
                                      </span>
                                    )}
                                    {item.reading && (
                                      <span className="font-mono text-xs text-stamp">{item.reading}</span>
                                    )}
                                  </div>
                                  <p className="text-sm text-ink/90 mt-0.5 leading-snug">{item.meaning}</p>
                                  {item.note && (
                                    <p className="text-xs text-secondary mt-1 leading-relaxed">{item.note}</p>
                                  )}
                                </div>
                              </div>

                              {item.japanese && (
                                <button
                                  type="button"
                                  onClick={() => handlePlayJp(item.japanese)}
                                  aria-label={copy.listenJp}
                                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 gm3-pill ${
                                    playingJp === item.japanese
                                      ? 'bg-primary text-onPrimary'
                                      : 'bg-surface-high text-secondary hover:text-primary'
                                  }`}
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
                          );
                        })}
                      </ul>
                    </article>
                  )}

                  {/* 3. Full Photo Reference Card */}
                  {m.visual && m.visual.kind === 'photo' && m.visual.photoUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setActivePhotoSrc(m.visual!.photoUrl!);
                        setStageMode('expanded');
                      }}
                      className="max-w-[340px] rounded-[20px] overflow-hidden bg-surface border border-outline-variant text-left group"
                    >
                      <img
                        src={m.visual.photoUrl}
                        alt={m.visual.caption || copy.photoStage}
                        className="w-full max-h-48 object-cover bg-canvas group-hover:scale-[1.015] transition-transform duration-300"
                      />
                      {m.visual.caption && (
                        <p className="px-3.5 py-2 text-xs text-secondary truncate">{m.visual.caption}</p>
                      )}
                    </button>
                  )}

                  {/* Spoken / Typed Text Bubble */}
                  {m.text && (
                    <div
                      className={`max-w-[85%] sm:max-w-[76%] rounded-[20px] px-4 py-3 text-[15px] leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-primary-container text-on-primary-container rounded-br-md'
                          : 'bg-surface text-ink rounded-bl-md border border-outline-variant/80'
                      }`}
                    >
                      {m.text}
                    </div>
                  )}
                </div>
              ))}

              {/* Calm tutor thinking shimmer */}
              {isThinking && (
                <div className="flex items-start animate-fade-in">
                  <div className="px-4 py-2.5 rounded-full bg-surface border border-outline-variant flex items-center gap-2 text-xs text-secondary">
                    <span className="inline-flex items-center gap-1" aria-hidden="true">
                      <span className="w-1.5 h-1.5 rounded-full bg-primary thinking-dot" />
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-primary thinking-dot"
                        style={{ animationDelay: '180ms' }}
                      />
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-primary thinking-dot"
                        style={{ animationDelay: '360ms' }}
                      />
                    </span>
                    <span>{copy.liveThinking}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Context-aware educational rail (shown once conversation starts so empty launcher isn't duplicated) */}
          {messages.length > 0 && (
            <div className="relative z-10 px-4 py-2.5 flex gap-2 overflow-x-auto no-scrollbar bg-surface-low border-t border-outline-variant shrink-0">
              {orderedPrompts.map((opt) => {
                const explored = usedPromptLabels.includes(opt.label);
                return (
                  <button
                    key={opt.label}
                    type="button"
                    disabled={!isConnected}
                    onClick={() => handleSelectStudyPrompt(opt)}
                    className={`h-9 px-3.5 text-xs font-medium whitespace-nowrap disabled:opacity-40 flex items-center gap-2 shrink-0 gm3-pill ${
                      explored
                        ? 'bg-surface text-secondary/70'
                        : 'bg-surface-high text-ink hover:bg-surface-highest'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${KIND_DOT[opt.kind]}`} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Immersive Voice-First Bottom Dock (additive safe padding) */}
          <div
            className={`relative z-20 px-3 sm:px-4 pt-3 pb-safe-3 bg-surface-low shrink-0 flex items-center gap-2 ${
              messages.length === 0 ? 'border-t border-outline-variant' : ''
            }`}
          >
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

            {/* Voice mic pill with live amplitude waveform when listening */}
            <button
              type="button"
              onClick={toggleMute}
              disabled={!isConnected}
              aria-label={isMuted ? copy.talkLabel : copy.muteLabel}
              className={`h-11 px-3.5 flex items-center justify-center gap-2 shrink-0 disabled:opacity-35 font-medium text-xs gm3-pill ${
                !isMuted
                  ? 'bg-error-container text-error ring-1 ring-error/50'
                  : 'bg-surface-high text-ink hover:bg-surface-highest'
              }`}
            >
              {!isMuted ? (
                <>
                  <VoiceWaveform active={!isMuted} getLevel={getMicLevel} tone="error" />
                  <span className="hidden sm:inline">{copy.muteLabel}</span>
                </>
              ) : (
                <>
                  <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
                    />
                  </svg>
                  <span className="hidden sm:inline">{copy.talkLabel}</span>
                </>
              )}
            </button>

            {/* Photo context button */}
            <button
              type="button"
              onClick={() => setPhotoMenuOpen((v) => !v)}
              aria-label={copy.bringPhotoBack}
              aria-expanded={photoMenuOpen}
              className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 gm3-pill ${
                photoMenuOpen
                  ? 'bg-primary-container text-on-primary-container'
                  : 'bg-surface-high text-secondary hover:text-ink'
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
              <>
                <button
                  type="button"
                  aria-label="Close photo menu"
                  onClick={() => setPhotoMenuOpen(false)}
                  className="fixed inset-0 z-30"
                />
                <div className="absolute bottom-[calc(100%+8px)] left-3 sm:left-4 z-40 tonal-popover rounded-[20px] p-2 flex flex-col gap-1 min-w-[220px] animate-fade-in">
                  {activePhotoSrc && (
                    <button
                      type="button"
                      onClick={handleBringPhotoBack}
                      className="px-3.5 py-2.5 rounded-xl text-left text-sm text-ink hover:bg-surface-highest flex items-center gap-2.5 transition-colors"
                    >
                      <svg className="w-4 h-4 text-primary shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
                    className="px-3.5 py-2.5 rounded-xl text-left text-sm text-ink hover:bg-surface-highest flex items-center gap-2.5 transition-colors"
                  >
                    <svg className="w-4 h-4 text-stamp shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    {copy.snapNewPhoto}
                  </button>
                </div>
              </>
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
              className="flex-1 min-w-0 h-11 bg-surface-high border border-outline-variant rounded-full px-4 text-base text-ink placeholder-secondary/75 focus:border-primary transition-colors"
            />

            <button
              type="button"
              onClick={() => send(inputValue)}
              disabled={!inputValue.trim() || !isConnected}
              aria-label="Send"
              className="w-11 h-11 rounded-full bg-primary text-onPrimary flex items-center justify-center disabled:opacity-35 disabled:bg-surface-high disabled:text-secondary shrink-0 gm3-pill"
            >
              <svg className="w-5 h-5 ml-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* Expanded fullscreen lightbox for inspecting tiny kanji */}
      {activePhotoSrc && stageMode === 'expanded' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.photoStage}
          className="fixed inset-0 z-[90] bg-canvas flex flex-col"
        >
          <div className="pt-safe bg-surface-low border-b border-outline-variant shrink-0">
            <div className="h-14 px-4 flex items-center justify-between">
              <span className="font-display text-base font-medium text-ink truncate">
                {result.title || copy.photoStage}
              </span>
              <button
                type="button"
                onClick={() => setStageMode('compact')}
                aria-label={copy.collapsePhoto}
                className="w-10 h-10 rounded-full bg-surface-high text-ink hover:bg-surface-highest flex items-center justify-center gm3-pill"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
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

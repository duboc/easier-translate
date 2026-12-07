import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CameraCapabilities, CameraFeed } from './components/CameraFeed';
import { HUDOverlay } from './components/HUDOverlay';
import { ResultCard } from './components/ResultCard';
import { HistoryDrawer } from './components/HistoryDrawer';
import { ConversationPanel } from './components/ConversationPanel';
import {
  deleteHistoryItem,
  loadHistory,
  loadLiveModels,
  retranslateCapture,
  toggleHistoryStar,
  translateCapture,
} from './services/translateService';
import { videoToDataUrl, stripDataUrl, fileToDataUrl, downscaleDataUrl } from './utils/image';
import { playJapaneseAudio } from './utils/tts';
import { unlockOutputAudio } from './hooks/useConversation';
import { t } from './utils/i18n';
import {
  CaptureSpeed,
  DetectedRegion,
  HistoryItem,
  LANG_LABELS,
  LiveModelChoice,
  SpotlightRegion,
  TargetLang,
  TranslationResult,
  TUTOR_VOICES,
  TutorVoice,
} from './types';

// Higher capture resolution for crisp small Japanese kanji OCR.
const CAPTURE_MAX_EDGE = 1536;
const CAPTURE_QUALITY = 0.82;

const FALLBACK_LIVE_MODEL: LiveModelChoice = {
  label: 'Gemini 3.8 Live (us-central1)',
  model: 'gemini-3.8-live',
  region: 'us-central1',
};

const App: React.FC = () => {
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeImageUrl, setActiveImageUrl] = useState<string | null>(null);
  const [frozenImage, setFrozenImage] = useState<string | null>(null);
  const [lastCaptureDataUrl, setLastCaptureDataUrl] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isFlipping, setIsFlipping] = useState(false);
  const [isCardCollapsed, setIsCardCollapsed] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<DetectedRegion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showFlash, setShowFlash] = useState(false);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  const [liveModel, setLiveModel] = useState<LiveModelChoice>(FALLBACK_LIVE_MODEL);
  const [conversationOpen, setConversationOpen] = useState(false);
  const [initialTutorPrompt, setInitialTutorPrompt] = useState<{
    label?: string;
    text: string;
    region?: DetectedRegion;
  } | null>(null);
  const [cameraCaps, setCameraCaps] = useState<CameraCapabilities | null>(null);

  const [targetLang, setTargetLang] = useState<TargetLang>(() =>
    localStorage.getItem('et_targetLang') === 'en' ? 'en' : 'pt'
  );
  const [captureSpeed, setCaptureSpeed] = useState<CaptureSpeed>(() =>
    localStorage.getItem('et_captureSpeed') === 'fast' ? 'fast' : 'accurate'
  );
  const [tutorVoice, setTutorVoice] = useState<TutorVoice>(() => {
    const saved = localStorage.getItem('et_tutorVoice') as TutorVoice | null;
    return TUTOR_VOICES.some((v) => v.id === saved) ? (saved as TutorVoice) : 'Sulafat';
  });
  const [showSettings, setShowSettings] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const copy = t(targetLang);

  useEffect(() => {
    loadLiveModels()
      .then((models) => {
        if (models[0]) setLiveModel(models[0]);
      })
      .catch(() => {});
    loadHistory()
      .then(setHistory)
      .catch(() => {});
  }, []);

  useEffect(() => {
    localStorage.setItem('et_targetLang', targetLang);
  }, [targetLang]);
  useEffect(() => {
    localStorage.setItem('et_captureSpeed', captureSpeed);
  }, [captureSpeed]);
  useEffect(() => {
    localStorage.setItem('et_tutorVoice', tutorVoice);
  }, [tutorVoice]);

  const activeHistoryItem = activeId ? history.find((h) => h.id === activeId) : null;

  const captureFrame = useCallback((): string | null => {
    if (!videoRef.current) return null;
    return videoToDataUrl(videoRef.current, CAPTURE_MAX_EDGE, CAPTURE_QUALITY);
  }, []);

  const runTranslation = useCallback(
    async (dataUrl: string) => {
      setError(null);
      setResult(null);
      setSelectedRegion(null);
      setIsCardCollapsed(false);
      setConversationOpen(false);
      setInitialTutorPrompt(null);
      setLastCaptureDataUrl(dataUrl);
      setFrozenImage(dataUrl);
      setIsAnalyzing(true);
      try {
        const resp = await translateCapture(stripDataUrl(dataUrl), targetLang, captureSpeed);
        setResult(resp.result);
        setActiveId(resp.id);
        setActiveImageUrl(resp.imageUrl);
        setHistory((prev) => [{ id: resp.id, result: resp.result, imageUrl: resp.imageUrl, starred: false }, ...prev]);
      } catch (err: any) {
        setError(err.message || 'Translation failed. Please try again.');
        setFrozenImage(null);
      } finally {
        setIsAnalyzing(false);
      }
    },
    [targetLang, captureSpeed]
  );

  const handleScan = useCallback(async () => {
    if (isAnalyzing) return;
    const dataUrl = captureFrame();
    if (!dataUrl) {
      setError('Could not capture a frame from the camera.');
      return;
    }
    if (navigator.vibrate) navigator.vibrate(40);
    setShowFlash(true);
    setTimeout(() => setShowFlash(false), 400);
    await runTranslation(dataUrl);
  }, [isAnalyzing, captureFrame, runTranslation]);

  const handleUpload = useCallback(
    async (file: File) => {
      try {
        const raw = await fileToDataUrl(file);
        const downscaled = await downscaleDataUrl(raw, CAPTURE_MAX_EDGE, CAPTURE_QUALITY);
        await runTranslation(downscaled);
      } catch (err: any) {
        setError(err.message || 'Could not read that image.');
      }
    },
    [runTranslation]
  );

  const handleFlipLanguage = useCallback(async () => {
    if (!result || isFlipping) return;
    const nextLang: TargetLang = result.targetLang === 'pt' ? 'en' : 'pt';
    setIsFlipping(true);
    setError(null);
    try {
      let resp;
      if (activeImageUrl) {
        resp = await retranslateCapture(activeImageUrl, nextLang, captureSpeed, activeId || undefined);
      } else if (frozenImage?.startsWith('data:')) {
        resp = await translateCapture(stripDataUrl(frozenImage), nextLang, captureSpeed);
      } else {
        return;
      }
      setTargetLang(nextLang);
      setResult(resp.result);
      setSelectedRegion(null);
      setHistory((prev) => prev.map((item) => (item.id === resp.id ? { ...item, result: resp.result } : item)));
    } catch (err: any) {
      setError(err.message || 'Could not re-translate capture.');
    } finally {
      setIsFlipping(false);
    }
  }, [activeId, activeImageUrl, captureSpeed, frozenImage, isFlipping, result]);

  const handleToggleStar = useCallback(async (item: HistoryItem) => {
    const next = !item.starred;
    setHistory((prev) => prev.map((h) => (h.id === item.id ? { ...h, starred: next } : h)));
    try {
      await toggleHistoryStar(item.id, next);
    } catch {
      setHistory((prev) => prev.map((h) => (h.id === item.id ? { ...h, starred: !next } : h)));
    }
  }, []);

  const handleDeleteHistory = useCallback(
    async (item: HistoryItem) => {
      setHistory((prev) => prev.filter((h) => h.id !== item.id));
      if (activeId === item.id) {
        setResult(null);
        setFrozenImage(null);
        setActiveId(null);
        setActiveImageUrl(null);
      }
      try {
        await deleteHistoryItem(item.id);
      } catch {
        loadHistory().then(setHistory).catch(() => {});
      }
    },
    [activeId]
  );

  const handleReset = useCallback(() => {
    setResult(null);
    setActiveId(null);
    setActiveImageUrl(null);
    setFrozenImage(null);
    setSelectedRegion(null);
    setIsCardCollapsed(false);
    setError(null);
    setConversationOpen(false);
    setInitialTutorPrompt(null);
  }, []);

  const handleSelectHistory = useCallback((item: HistoryItem) => {
    setConversationOpen(false);
    setInitialTutorPrompt(null);
    setSelectedRegion(null);
    setIsCardCollapsed(false);
    setResult(item.result);
    setActiveId(item.id);
    setActiveImageUrl(item.imageUrl);
    setFrozenImage(item.imageUrl);
    setIsHistoryOpen(false);
  }, []);

  const openChatWithRegion = useCallback(
    (region: DetectedRegion) => {
      unlockOutputAudio();
      const label =
        targetLang === 'pt'
          ? `Explique "${region.japanese}"`
          : `Explain "${region.japanese}"`;
      const prompt =
        targetLang === 'pt'
          ? `Explique esta parte da foto: "${region.japanese}" (em box_2d [${region.box_2d.join(', ')}]). Quebre os kanjis e pronúncia no show_study_card e dê uma explicação curta falada.`
          : `Explain this part of the photo: "${region.japanese}" (at box_2d [${region.box_2d.join(', ')}]). Show the kanji breakdown and pronunciation in show_study_card and explain briefly aloud.`;
      setInitialTutorPrompt({ label, text: prompt, region });
      setConversationOpen(true);
    },
    [targetLang]
  );

  const previewSpotlight: SpotlightRegion | null = selectedRegion
    ? {
        id: selectedRegion.id,
        box_2d: selectedRegion.box_2d,
        japanese: selectedRegion.japanese,
        reading: selectedRegion.reading,
        meaning: selectedRegion.translation,
        source: 'user',
      }
    : null;

  const cameraPaused = Boolean(frozenImage || isHistoryOpen || conversationOpen);

  return (
    <div className="relative w-full h-dvh bg-[var(--bg)] overflow-hidden">
      <CameraFeed
        videoRef={videoRef}
        frozenImage={frozenImage}
        paused={cameraPaused}
        regions={result?.regions}
        spotlight={previewSpotlight}
        targetLang={targetLang}
        onSelectRegion={(reg) => setSelectedRegion((prev) => (prev?.id === reg.id ? null : reg))}
        onCapabilitiesChange={setCameraCaps}
      />

      {showFlash && <div className="absolute inset-0 bg-primary/30 z-50 pointer-events-none capture-flash" />}

      {/* Top bar */}
      <div className="absolute top-0 left-0 right-0 z-30 pt-safe mt-4 px-4 flex items-center justify-between pointer-events-none">
        <button
          onClick={() => setIsHistoryOpen(true)}
          aria-label={copy.history}
          className="p-3 rounded-full warm-glass text-[var(--text)] hover:border-primary/30 transition-all active:scale-95 pointer-events-auto"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
        </button>

        <div className="warm-glass px-4 py-1.5 rounded-full flex items-center gap-2">
          <div className="flex gap-0.5">
            <div className="w-1 h-1 rounded-full bg-gRed" />
            <div className="w-1 h-1 rounded-full bg-gYellow" />
            <div className="w-1 h-1 rounded-full bg-gGreen" />
            <div className="w-1 h-1 rounded-full bg-gBlue" />
          </div>
          <span className="text-xs font-serif text-[var(--text)] tracking-wide">Easier Translate</span>
        </div>

        <button
          onClick={() => setShowSettings((v) => !v)}
          aria-label="Settings"
          className="p-3 rounded-full warm-glass text-secondary hover:text-primary hover:border-primary/30 transition-all active:scale-95 pointer-events-auto"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
            />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </button>
      </div>

      {/* Unified Settings Popover */}
      {showSettings && (
        <div className="absolute inset-0 z-40" onClick={() => setShowSettings(false)}>
          <div className="absolute inset-0 bg-black/35" />
          <div
            className="fixed top-20 right-4 w-[min(280px,calc(100vw-2rem))] max-h-[75vh] overflow-y-auto warm-glass rounded-2xl p-3.5 shadow-2xl animate-fade-in flex flex-col gap-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <p className="text-[10px] font-mono text-secondary uppercase tracking-widest mb-2 px-1">
                {copy.settingsLang}
              </p>
              <div className="flex gap-2">
                {(['pt', 'en'] as const).map((l) => (
                  <button
                    key={l}
                    onClick={() => setTargetLang(l)}
                    className={`flex-1 py-2 rounded-full text-xs font-medium transition-all ${
                      targetLang === l
                        ? 'bg-primary text-onPrimary'
                        : 'bg-[var(--surface-variant)] text-secondary hover:text-[var(--text)]'
                    }`}
                  >
                    {LANG_LABELS[l]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-[10px] font-mono text-secondary uppercase tracking-widest mb-2 px-1">
                {copy.settingsSpeed}
              </p>
              <div className="flex gap-2">
                {(
                  [
                    { id: 'accurate', label: copy.speedAccurate },
                    { id: 'fast', label: copy.speedFast },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    onClick={() => setCaptureSpeed(mode.id)}
                    className={`flex-1 py-2 px-2 rounded-full text-[11px] font-medium transition-all ${
                      captureSpeed === mode.id
                        ? 'bg-primary text-onPrimary'
                        : 'bg-[var(--surface-variant)] text-secondary hover:text-[var(--text)]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-[10px] font-mono text-secondary uppercase tracking-widest mb-2 px-1">
                {copy.settingsVoice}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {TUTOR_VOICES.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => setTutorVoice(v.id)}
                    className={`py-1.5 px-2.5 rounded-full text-[11px] font-medium transition-all ${
                      tutorVoice === v.id
                        ? 'bg-primary text-onPrimary'
                        : 'bg-[var(--surface-variant)] text-secondary hover:text-[var(--text)]'
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Selected region floating bar on the frozen photo (lets user hear or ask tutor right away!) */}
      {result && selectedRegion && !conversationOpen && (
        <div className="absolute top-20 inset-x-4 z-30 warm-glass border-gYellow/35 rounded-2xl px-3.5 py-2.5 shadow-2xl animate-fade-in flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-jp text-sm font-medium text-white truncate">
              {selectedRegion.japanese}
              {selectedRegion.reading && (
                <span className="font-mono text-xs text-gYellow ml-1.5">{selectedRegion.reading}</span>
              )}
            </p>
            <p className="text-xs text-[var(--text)]/90 truncate">{selectedRegion.translation}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => playJapaneseAudio(selectedRegion.japanese)}
              aria-label={copy.listenJp}
              className="p-2 rounded-full bg-white/10 text-white hover:text-primary active:scale-95"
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
            <button
              type="button"
              onClick={() => openChatWithRegion(selectedRegion)}
              className="px-3 py-1.5 rounded-full bg-primary text-onPrimary text-xs font-medium active:scale-95"
            >
              {copy.askAboutRegion}
            </button>
          </div>
        </div>
      )}

      {/* Capture reticle + shutter */}
      {!result && (
        <div className="absolute inset-0 z-10">
          <HUDOverlay
            isScanning={isAnalyzing}
            targetLang={targetLang}
            cameraCaps={cameraCaps}
            onScan={handleScan}
            onUpload={handleUpload}
          />
        </div>
      )}

      {/* Capture result card */}
      {result && (
        <div className="absolute inset-x-0 bottom-0 z-20 p-4 pb-safe pointer-events-none">
          <div className="pointer-events-auto max-w-xl mx-auto">
            <ResultCard
              result={result}
              targetLang={targetLang}
              starred={activeHistoryItem?.starred}
              isFlipping={isFlipping}
              isCollapsed={isCardCollapsed}
              onToggleCollapse={() => setIsCardCollapsed((v) => !v)}
              onToggleStar={activeHistoryItem ? () => handleToggleStar(activeHistoryItem) : undefined}
              onFlipLang={handleFlipLanguage}
              onClose={handleReset}
              onAsk={(studyOpt) => {
                setInitialTutorPrompt(
                  studyOpt ? { label: studyOpt.label, text: studyOpt.prompt } : null
                );
                setConversationOpen(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Error toast with Retry */}
      {error && (
        <div className="absolute top-24 left-4 right-4 max-w-md mx-auto z-50 warm-glass border-error/30 p-4 rounded-2xl shadow-2xl animate-fade-in pointer-events-auto">
          <div className="flex justify-between items-start gap-3">
            <div>
              <p className="font-mono text-error text-[10px] font-medium mb-1 uppercase tracking-widest">
                {copy.errorLabel}
              </p>
              <p className="text-sm text-[var(--text)]">{error}</p>
              {lastCaptureDataUrl && !result && (
                <button
                  type="button"
                  onClick={() => runTranslation(lastCaptureDataUrl)}
                  className="mt-2 px-3 py-1 rounded-full bg-primary text-onPrimary text-xs font-medium"
                >
                  {copy.retry}
                </button>
              )}
            </div>
            <button onClick={() => setError(null)} aria-label="Dismiss" className="text-secondary hover:text-[var(--text)]">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      <HistoryDrawer
        isOpen={isHistoryOpen}
        history={history}
        targetLang={targetLang}
        onSelect={handleSelectHistory}
        onToggleStar={handleToggleStar}
        onDelete={handleDeleteHistory}
        onClose={() => setIsHistoryOpen(false)}
      />

      {/* Live tutor conversation connected to the captured photo */}
      {conversationOpen && result && (
        <ConversationPanel
          result={result}
          imageSrc={frozenImage}
          liveModel={liveModel}
          targetLang={targetLang}
          voice={tutorVoice}
          initialPrompt={initialTutorPrompt}
          onClose={() => setConversationOpen(false)}
        />
      )}
    </div>
  );
};

export default App;

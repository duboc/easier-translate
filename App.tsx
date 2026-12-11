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
import {
  checkIapSession,
  cleanIapRefreshParam,
  consumePendingIapState,
  IapSessionExpiredError,
  subscribeSessionState,
  triggerIapReload,
} from './services/iapSession';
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
  const [sessionExpired, setSessionExpired] = useState(false);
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
  const activeIdRef = useRef<string | null>(null);
  const conversationOpenRef = useRef(false);
  const isAnalyzingRef = useRef(false);
  const lastHiddenAtRef = useRef<number | null>(null);
  const pendingViewRef = useRef<{ activeId: string | null; openChat: boolean } | null>(null);
  const bootHandledRef = useRef(false);
  const copy = t(targetLang);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
  useEffect(() => {
    conversationOpenRef.current = conversationOpen;
  }, [conversationOpen]);
  useEffect(() => {
    isAnalyzingRef.current = isAnalyzing;
  }, [isAnalyzing]);

  useEffect(() => {
    cleanIapRefreshParam();
    const unsub = subscribeSessionState(setSessionExpired);

    loadLiveModels()
      .then((models) => {
        if (models[0]) setLiveModel(models[0]);
      })
      .catch((err) => {
        if (err instanceof IapSessionExpiredError) triggerIapReload();
      });

    loadHistory()
      .then((items) => {
        setHistory(items);
        const pendingView = pendingViewRef.current;
        if (pendingView?.activeId) {
          pendingViewRef.current = null;
          const match = items.find((h) => h.id === pendingView.activeId);
          if (match) {
            setResult(match.result);
            setActiveId(match.id);
            setActiveImageUrl(match.imageUrl);
            setFrozenImage(match.imageUrl);
            if (pendingView.openChat) {
              setConversationOpen(true);
            }
          }
        }
      })
      .catch((err) => {
        if (err instanceof IapSessionExpiredError) triggerIapReload();
      });

    return unsub;
  }, []);

  // Proactive IAP session check when returning to an idle mobile tab or PWA.
  useEffect(() => {
    const verifyAndRecover = async () => {
      const ok = await checkIapSession();
      if (!ok && !conversationOpenRef.current && !isAnalyzingRef.current) {
        triggerIapReload({
          pendingState: activeIdRef.current
            ? { kind: 'view', activeId: activeIdRef.current, openChat: false }
            : undefined,
        });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAtRef.current = Date.now();
        return;
      }
      if (document.visibilityState === 'visible') {
        const hiddenAt = lastHiddenAtRef.current;
        lastHiddenAtRef.current = null;
        if (hiddenAt && Date.now() - hiddenAt >= 60_000) {
          verifyAndRecover();
        }
      }
    };

    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        verifyAndRecover();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  useEffect(() => {
    if (!showSettings) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowSettings(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSettings]);

  useEffect(() => {
    localStorage.setItem('et_targetLang', targetLang);
    document.documentElement.lang = targetLang === 'pt' ? 'pt-BR' : 'en';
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
    async (dataUrl: string, overrideLang?: TargetLang, overrideSpeed?: CaptureSpeed) => {
      const lang = overrideLang ?? targetLang;
      const speed = overrideSpeed ?? captureSpeed;
      setError(null);
      setResult(null);
      setSelectedRegion(null);
      setIsCardCollapsed(false);
      setConversationOpen(false);
      setInitialTutorPrompt(null);
      setLastCaptureDataUrl(dataUrl);
      setFrozenImage(dataUrl);
      setIsAnalyzing(true);
      let redirectingForAuth = false;
      try {
        const resp = await translateCapture(stripDataUrl(dataUrl), lang, speed);
        setResult(resp.result);
        setActiveId(resp.id);
        setActiveImageUrl(resp.imageUrl);
        setHistory((prev) => [{ id: resp.id, result: resp.result, imageUrl: resp.imageUrl, starred: false }, ...prev]);
      } catch (err: any) {
        if (err instanceof IapSessionExpiredError) {
          redirectingForAuth = triggerIapReload({
            pendingState: { kind: 'capture', dataUrl, targetLang: lang, speed },
          });
          if (!redirectingForAuth) {
            setFrozenImage(null);
          }
          return;
        }
        setError(err.message || 'Translation failed. Please try again.');
        setFrozenImage(null);
      } finally {
        if (!redirectingForAuth) {
          setIsAnalyzing(false);
        }
      }
    },
    [targetLang, captureSpeed]
  );

  // Resume an interrupted capture, language flip, or view right after an IAP re-auth bounce.
  useEffect(() => {
    if (bootHandledRef.current) return;
    bootHandledRef.current = true;
    const pending = consumePendingIapState();
    if (!pending) return;

    if (pending.kind === 'capture') {
      setTargetLang(pending.targetLang);
      setCaptureSpeed(pending.speed);
      runTranslation(pending.dataUrl, pending.targetLang, pending.speed);
    } else if (pending.kind === 'retranslate') {
      setIsFlipping(true);
      retranslateCapture(pending.existingImagePath, pending.targetLang, pending.speed, pending.recordId)
        .then((resp) => {
          setTargetLang(pending.targetLang);
          setResult(resp.result);
          setActiveId(resp.id);
          setActiveImageUrl(resp.imageUrl);
          setFrozenImage(resp.imageUrl);
          setHistory((prev) => prev.map((item) => (item.id === resp.id ? { ...item, result: resp.result } : item)));
        })
        .catch((err: any) => {
          if (!(err instanceof IapSessionExpiredError)) {
            setError(err.message || 'Could not re-translate capture.');
          }
        })
        .finally(() => setIsFlipping(false));
    } else if (pending.kind === 'view') {
      pendingViewRef.current = { activeId: pending.activeId, openChat: pending.openChat };
    }
  }, [runTranslation]);

  const handleScan = useCallback(async () => {
    if (isAnalyzing) return;
    const dataUrl = captureFrame();
    if (!dataUrl) {
      setError('Could not capture a frame from the camera.');
      return;
    }
    if (navigator.vibrate) navigator.vibrate(40);
    setShowFlash(true);
    setTimeout(() => setShowFlash(false), 380);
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
      if (err instanceof IapSessionExpiredError) {
        if (activeImageUrl) {
          triggerIapReload({
            pendingState: {
              kind: 'retranslate',
              existingImagePath: activeImageUrl,
              targetLang: nextLang,
              speed: captureSpeed,
              recordId: activeId || undefined,
            },
          });
        } else if (frozenImage?.startsWith('data:')) {
          triggerIapReload({
            pendingState: { kind: 'capture', dataUrl: frozenImage, targetLang: nextLang, speed: captureSpeed },
          });
        }
        return;
      }
      setError(err.message || 'Could not re-translate capture.');
    } finally {
      setIsFlipping(false);
    }
  }, [activeId, activeImageUrl, captureSpeed, frozenImage, isFlipping, result]);

  const handleToggleStar = useCallback(
    async (item: HistoryItem) => {
      const next = !item.starred;
      setHistory((prev) => prev.map((h) => (h.id === item.id ? { ...h, starred: next } : h)));
      try {
        await toggleHistoryStar(item.id, next);
      } catch (err) {
        setHistory((prev) => prev.map((h) => (h.id === item.id ? { ...h, starred: !next } : h)));
        if (err instanceof IapSessionExpiredError) {
          triggerIapReload({
            pendingState: activeId ? { kind: 'view', activeId, openChat: false } : undefined,
          });
        }
      }
    },
    [activeId]
  );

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
      } catch (err) {
        if (err instanceof IapSessionExpiredError) {
          triggerIapReload();
          return;
        }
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
      const label = targetLang === 'pt' ? `Explique "${region.japanese}"` : `Explain "${region.japanese}"`;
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
    <main className="relative w-full h-dvh bg-canvas text-ink overflow-hidden">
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

      {showFlash && <div className="absolute inset-0 bg-primary/25 z-50 pointer-events-none capture-flash" />}

      {/* Constant-height floating top bar */}
      <div className="absolute top-0 left-0 right-0 z-30 pt-safe mt-3.5 px-4 flex items-center justify-between pointer-events-none">
        <button
          type="button"
          onClick={() => {
            setIsHistoryOpen(true);
            if (history.length === 0) {
              loadHistory()
                .then(setHistory)
                .catch((err) => {
                  if (err instanceof IapSessionExpiredError) triggerIapReload();
                });
            }
          }}
          aria-label={copy.history}
          className="w-11 h-11 rounded-full tonal-bar hover:bg-surface-high text-ink flex items-center justify-center pointer-events-auto gm3-pill"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.7}
              d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
        </button>

        <div className="tonal-bar px-4 h-10 rounded-full flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-stamp" aria-hidden="true" />
          <span className="font-display text-sm font-medium text-ink tracking-[-0.01em]">Easier Translate</span>
        </div>

        <button
          type="button"
          onClick={() => setShowSettings((v) => !v)}
          aria-label="Settings"
          aria-expanded={showSettings}
          className={`w-11 h-11 rounded-full flex items-center justify-center pointer-events-auto gm3-pill ${
            showSettings
              ? 'bg-primary-container text-on-primary-container shadow-lg'
              : 'tonal-bar hover:bg-surface-high text-secondary hover:text-ink'
          }`}
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.7}
              d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
            />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </button>
      </div>

      {/* Accessible Unified Settings Popover */}
      {showSettings && (
        <>
          <button
            type="button"
            aria-label="Close settings"
            onClick={() => setShowSettings(false)}
            className="fixed inset-0 z-40 bg-canvas/55 animate-fade-in"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Settings"
            className="fixed top-[calc(4.25rem+env(safe-area-inset-top,0px))] right-4 z-50 w-[min(300px,calc(100vw-2rem))] max-h-[75vh] overflow-y-auto tonal-popover rounded-[24px] p-4 animate-card-enter flex flex-col gap-4"
          >
            <div>
              <p className="text-xs font-medium text-secondary mb-2">{copy.settingsLang}</p>
              <div className="grid grid-cols-2 gap-[2px]">
                {(['pt', 'en'] as const).map((l, idx) => {
                  const active = targetLang === l;
                  const radius = idx === 0 ? 'rounded-l-full rounded-r-md' : 'rounded-r-full rounded-l-md';
                  return (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setTargetLang(l)}
                      className={`h-10 text-xs font-medium transition-colors ${
                        active
                          ? 'rounded-full bg-primary-container text-on-primary-container'
                          : `${radius} bg-surface-highest text-secondary hover:text-ink`
                      }`}
                    >
                      {LANG_LABELS[l]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-secondary mb-2">{copy.settingsSpeed}</p>
              <div className="grid grid-cols-2 gap-[2px]">
                {(
                  [
                    { id: 'accurate', label: copy.speedAccurate },
                    { id: 'fast', label: copy.speedFast },
                  ] as const
                ).map((mode, idx) => {
                  const active = captureSpeed === mode.id;
                  const radius = idx === 0 ? 'rounded-l-full rounded-r-md' : 'rounded-r-full rounded-l-md';
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setCaptureSpeed(mode.id)}
                      className={`h-10 px-2 text-xs font-medium transition-colors ${
                        active
                          ? 'rounded-full bg-primary-container text-on-primary-container'
                          : `${radius} bg-surface-highest text-secondary hover:text-ink`
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-secondary mb-2">{copy.settingsVoice}</p>
              <div className="grid grid-cols-2 gap-1.5">
                {TUTOR_VOICES.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setTutorVoice(v.id)}
                    className={`h-9 px-3 text-xs font-medium gm3-pill ${
                      tutorVoice === v.id
                        ? 'bg-primary-container text-on-primary-container'
                        : 'bg-surface-highest text-secondary hover:text-ink'
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Selected region floating bar on the frozen photo */}
      {result && selectedRegion && !conversationOpen && (
        <div className="absolute top-[calc(4.25rem+env(safe-area-inset-top,0px))] inset-x-4 max-w-xl mx-auto z-30 tonal-sheet ring-1 ring-inset ring-stamp/50 rounded-[20px] px-4 py-3 animate-card-enter flex items-center justify-between gap-2.5">
          <div className="min-w-0">
            <p className="font-jp text-base font-medium text-ink truncate">
              {selectedRegion.japanese}
              {selectedRegion.reading && (
                <span className="font-mono text-xs text-stamp ml-2">{selectedRegion.reading}</span>
              )}
            </p>
            <p className="text-xs text-secondary truncate mt-0.5">{selectedRegion.translation}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => playJapaneseAudio(selectedRegion.japanese)}
              aria-label={copy.listenJp}
              className="w-10 h-10 rounded-full bg-surface-high text-ink hover:text-primary flex items-center justify-center gm3-pill"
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
              className="h-10 px-3.5 bg-primary text-onPrimary text-xs font-semibold gm3-pill"
            >
              {copy.askAboutRegion}
            </button>
            <button
              type="button"
              onClick={() => setSelectedRegion(null)}
              aria-label="Clear selection"
              className="w-9 h-9 rounded-full bg-surface-high text-secondary hover:text-ink flex items-center justify-center gm3-pill"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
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

      {/* Capture result sheet (additive bottom safe padding) */}
      {result && (
        <div className="absolute inset-x-0 bottom-0 z-20 px-4 pt-4 pb-safe-4 pointer-events-none">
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
                setInitialTutorPrompt(studyOpt ? { label: studyOpt.label, text: studyOpt.prompt } : null);
                setConversationOpen(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Session expired recovery banner (shown if auto-reload hits loop guard or user cancelled) */}
      {sessionExpired && !conversationOpen && (
        <div
          role="alert"
          className="absolute top-[calc(4.5rem+env(safe-area-inset-top,0px))] left-4 right-4 max-w-md mx-auto z-50 tonal-popover ring-1 ring-inset ring-stamp/55 p-4 rounded-[20px] animate-card-enter pointer-events-auto"
        >
          <div className="flex justify-between items-start gap-3">
            <div>
              <p className="text-xs font-medium text-stamp mb-1">{copy.sessionExpiredTitle}</p>
              <p className="text-sm text-ink leading-snug">{copy.sessionExpiredBody}</p>
              <button
                type="button"
                onClick={() =>
                  triggerIapReload({
                    force: true,
                    pendingState:
                      lastCaptureDataUrl && !result
                        ? { kind: 'capture', dataUrl: lastCaptureDataUrl, targetLang, speed: captureSpeed }
                        : activeId
                          ? { kind: 'view', activeId, openChat: false }
                          : undefined,
                  })
                }
                className="mt-2.5 h-9 px-4 bg-primary text-onPrimary text-xs font-semibold gm3-pill"
              >
                {copy.reconnectSession}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSessionExpired(false)}
              aria-label="Dismiss"
              className="w-9 h-9 rounded-full text-secondary hover:text-ink hover:bg-surface-highest flex items-center justify-center shrink-0"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Error alert toast with Retry */}
      {error && !sessionExpired && (
        <div
          role="alert"
          className="absolute top-[calc(4.5rem+env(safe-area-inset-top,0px))] left-4 right-4 max-w-md mx-auto z-50 tonal-popover ring-1 ring-inset ring-error/45 p-4 rounded-[20px] animate-card-enter pointer-events-auto"
        >
          <div className="flex justify-between items-start gap-3">
            <div>
              <p className="text-xs font-medium text-error mb-1">{copy.errorLabel}</p>
              <p className="text-sm text-ink leading-snug">{error}</p>
              {lastCaptureDataUrl && !result && (
                <button
                  type="button"
                  onClick={() => runTranslation(lastCaptureDataUrl)}
                  className="mt-2.5 h-9 px-4 bg-primary text-onPrimary text-xs font-semibold gm3-pill"
                >
                  {copy.retry}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss"
              className="w-9 h-9 rounded-full text-secondary hover:text-ink hover:bg-surface-highest flex items-center justify-center shrink-0"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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

      {/* Immersive Live Tutor Split Studio */}
      {conversationOpen && result && (
        <ConversationPanel
          activeId={activeId}
          result={result}
          imageSrc={frozenImage}
          liveModel={liveModel}
          targetLang={targetLang}
          voice={tutorVoice}
          sessionExpired={sessionExpired}
          initialPrompt={initialTutorPrompt}
          onClose={() => setConversationOpen(false)}
        />
      )}
    </main>
  );
};

export default App;

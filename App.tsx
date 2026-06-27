import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CameraFeed } from './components/CameraFeed';
import { HUDOverlay } from './components/HUDOverlay';
import { ResultCard } from './components/ResultCard';
import { HistoryDrawer } from './components/HistoryDrawer';
import { ConversationPanel } from './components/ConversationPanel';
import { loadHistory, loadLiveModels, translateCapture } from './services/translateService';
import { videoToDataUrl, stripDataUrl, fileToDataUrl, downscaleDataUrl } from './utils/image';
import { HistoryItem, LiveModelChoice, TranslationResult } from './types';

const CAPTURE_MAX_EDGE = 1024;
const CAPTURE_QUALITY = 0.7;

const FALLBACK_LIVE_MODEL: LiveModelChoice = {
  label: 'Flash Live (us-central1)',
  model: 'gemini-3.1-flash-live-preview-04-2026',
  region: 'us-central1',
};

const App: React.FC = () => {
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [frozenImage, setFrozenImage] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showFlash, setShowFlash] = useState(false);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  const [liveModel, setLiveModel] = useState<LiveModelChoice>(FALLBACK_LIVE_MODEL);
  const [conversationOpen, setConversationOpen] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    loadLiveModels().then((models) => { if (models[0]) setLiveModel(models[0]); }).catch(() => {});
    loadHistory().then(setHistory).catch(() => {});
  }, []);

  const captureFrame = useCallback((): string | null => {
    if (!videoRef.current) return null;
    return videoToDataUrl(videoRef.current, CAPTURE_MAX_EDGE, CAPTURE_QUALITY);
  }, []);

  const runTranslation = useCallback(async (dataUrl: string) => {
    setError(null);
    setResult(null);
    setConversationOpen(false);
    setFrozenImage(dataUrl);
    setIsAnalyzing(true);
    try {
      const resp = await translateCapture(stripDataUrl(dataUrl));
      setResult(resp.result);
      setHistory((prev) => [{ id: resp.id, result: resp.result, imageUrl: resp.imageUrl }, ...prev]);
    } catch (err: any) {
      setError(err.message || 'Translation failed. Please try again.');
      setFrozenImage(null);
    } finally {
      setIsAnalyzing(false);
    }
  }, []);

  const handleScan = useCallback(async () => {
    if (isAnalyzing) return;
    const dataUrl = captureFrame();
    if (!dataUrl) { setError('Could not capture a frame from the camera.'); return; }
    if (navigator.vibrate) navigator.vibrate(40);
    setShowFlash(true);
    setTimeout(() => setShowFlash(false), 400);
    await runTranslation(dataUrl);
  }, [isAnalyzing, captureFrame, runTranslation]);

  const handleUpload = useCallback(async (file: File) => {
    try {
      const raw = await fileToDataUrl(file);
      const downscaled = await downscaleDataUrl(raw, CAPTURE_MAX_EDGE, CAPTURE_QUALITY);
      await runTranslation(downscaled);
    } catch (err: any) {
      setError(err.message || 'Could not read that image.');
    }
  }, [runTranslation]);

  const handleReset = useCallback(() => {
    setResult(null);
    setFrozenImage(null);
    setError(null);
    setConversationOpen(false);
  }, []);

  const handleSelectHistory = useCallback((item: HistoryItem) => {
    setConversationOpen(false);
    setResult(item.result);
    setFrozenImage(item.imageUrl);
    setIsHistoryOpen(false);
  }, []);

  return (
    <div className="relative w-full h-dvh bg-[var(--bg)] overflow-hidden">
      <CameraFeed videoRef={videoRef} frozenImage={frozenImage} />

      {showFlash && <div className="absolute inset-0 bg-primary/30 z-50 pointer-events-none capture-flash" />}

      {/* Top bar */}
      <div className="absolute top-0 left-0 right-0 z-30 pt-safe mt-4 px-4 flex items-center justify-between pointer-events-none">
        <button
          onClick={() => setIsHistoryOpen(true)}
          aria-label="History"
          className="p-3 rounded-full warm-glass text-[var(--text)] hover:border-primary/30 transition-all active:scale-95 pointer-events-auto"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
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

        <div className="w-11" />
      </div>

      {/* Capture reticle + shutter */}
      {!result && (
        <div className="absolute inset-0 z-10">
          <HUDOverlay isScanning={isAnalyzing} onScan={handleScan} onUpload={handleUpload} />
        </div>
      )}

      {/* Capture result */}
      {result && (
        <div className="absolute inset-x-0 bottom-0 z-20 p-4 pb-safe pointer-events-none">
          <div className="pointer-events-auto">
            <ResultCard result={result} onClose={handleReset} onAsk={() => setConversationOpen(true)} />
          </div>
        </div>
      )}

      {/* Error toast */}
      {error && (
        <div className="absolute top-24 left-4 right-4 z-50 warm-glass border-error/30 p-4 rounded-2xl shadow-2xl animate-fade-in pointer-events-auto">
          <div className="flex justify-between items-start gap-3">
            <div>
              <p className="font-mono text-error text-[10px] font-medium mb-1 uppercase tracking-widest">Error</p>
              <p className="text-sm text-[var(--text)]">{error}</p>
            </div>
            <button onClick={() => setError(null)} aria-label="Dismiss" className="text-secondary hover:text-[var(--text)]">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>
      )}

      <HistoryDrawer
        isOpen={isHistoryOpen}
        history={history}
        onSelect={handleSelectHistory}
        onClose={() => setIsHistoryOpen(false)}
      />

      {/* Conversation about the captured text */}
      {conversationOpen && result && (
        <ConversationPanel result={result} liveModel={liveModel} onClose={() => setConversationOpen(false)} />
      )}
    </div>
  );
};

export default App;

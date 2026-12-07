import React, { useRef } from 'react';
import { TargetLang } from '../types';
import { CameraCapabilities } from './CameraFeed';
import { t } from '../utils/i18n';

interface HUDOverlayProps {
  isScanning: boolean;
  targetLang: TargetLang;
  cameraCaps?: CameraCapabilities | null;
  onScan: () => void;
  onUpload: (file: File) => void;
}

export const HUDOverlay: React.FC<HUDOverlayProps> = ({
  isScanning,
  targetLang,
  cameraCaps,
  onScan,
  onUpload,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const copy = t(targetLang);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) onUpload(e.target.files[0]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <>
      {/* Cartographic drafting reticle with subtle corner ticks */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="relative w-[80vw] max-w-[380px] aspect-[4/3] overflow-hidden -mt-10">
          <div
            className={`absolute top-0 left-0 w-7 h-7 border-t-2 border-l-2 rounded-tl-xl transition-colors ${
              isScanning ? 'border-stamp' : 'border-primary/80'
            }`}
          />
          <div
            className={`absolute top-0 right-0 w-7 h-7 border-t-2 border-r-2 rounded-tr-xl transition-colors ${
              isScanning ? 'border-stamp' : 'border-primary/80'
            }`}
          />
          <div
            className={`absolute bottom-0 left-0 w-7 h-7 border-b-2 border-l-2 rounded-bl-xl transition-colors ${
              isScanning ? 'border-stamp' : 'border-primary/80'
            }`}
          />
          <div
            className={`absolute bottom-0 right-0 w-7 h-7 border-b-2 border-r-2 rounded-br-xl transition-colors ${
              isScanning ? 'border-stamp' : 'border-primary/80'
            }`}
          />
          {!isScanning && (
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full border border-ink/35" />
          )}
          {isScanning && (
            <div className="absolute inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-stamp to-transparent animate-scan-line" />
          )}
        </div>
      </div>

      {/* Unified bottom control column so chips, shutter, and caption never collide on any safe-area inset */}
      <div className="absolute inset-x-0 bottom-0 pb-safe-4 px-6 flex flex-col items-center gap-3.5 pointer-events-none">
        <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={handleFileChange} />

        {/* Hardware chips (torch / zoom - only shown when device supports them) */}
        {!isScanning && (cameraCaps?.hasTorch || cameraCaps?.hasZoom) && (
          <div className="flex items-center gap-2 pointer-events-auto">
            {cameraCaps.hasZoom && (
              <button
                type="button"
                onClick={cameraCaps.toggleZoom}
                className="h-9 px-3.5 tonal-bar hover:bg-surface-high text-xs font-mono text-ink tabular-nums gm3-pill"
              >
                {cameraCaps.zoom.toFixed(1).replace('.0', '')}x
              </button>
            )}
            {cameraCaps.hasTorch && (
              <button
                type="button"
                onClick={cameraCaps.toggleTorch}
                aria-label="Flashlight"
                aria-pressed={cameraCaps.torchOn}
                className={`w-9 h-9 flex items-center justify-center gm3-pill ${
                  cameraCaps.torchOn
                    ? 'bg-stamp-container text-stamp ring-1 ring-inset ring-stamp/50'
                    : 'tonal-bar text-ink hover:bg-surface-high'
                }`}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </button>
            )}
          </div>
        )}

        {/* Shutter + upload row */}
        <div className="relative w-full max-w-sm flex items-center justify-center pointer-events-auto">
          <button
            type="button"
            onClick={onScan}
            disabled={isScanning}
            aria-label={copy.tapToTranslate}
            className={`relative flex items-center justify-center rounded-full transition-all duration-200 z-10 ${
              isScanning ? 'w-16 h-16 scale-95 cursor-wait' : 'w-20 h-20 hover:scale-[1.04] active:scale-95'
            }`}
          >
            <span
              className={`absolute inset-0 rounded-full border-[3px] transition-colors ${
                isScanning ? 'border-stamp' : 'border-primary'
              }`}
            />
            <span
              className={`transition-all duration-200 ${
                isScanning ? 'w-8 h-8 rounded-xl bg-stamp' : 'w-[62px] h-[62px] rounded-full bg-ink'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isScanning}
            aria-label={copy.uploadPhoto}
            className={`absolute right-2 sm:right-6 w-12 h-12 tonal-bar hover:bg-surface-high text-ink flex items-center justify-center gm3-pill ${
              isScanning ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.8}
                d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
              />
            </svg>
          </button>
        </div>

        <p className="text-center text-xs font-medium text-secondary max-w-xs truncate">
          {isScanning ? copy.readingJapanese : copy.tapToTranslate}
        </p>
      </div>
    </>
  );
};

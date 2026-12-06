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
      {/* Subtle framing corners */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="relative w-[78vw] max-w-[360px] aspect-[4/3] overflow-hidden">
          <div
            className={`absolute top-0 left-0 w-8 h-8 border-t-[1.5px] border-l-[1.5px] rounded-tl-xl ${
              isScanning ? 'border-primary/90' : 'border-primary/55'
            }`}
          />
          <div
            className={`absolute top-0 right-0 w-8 h-8 border-t-[1.5px] border-r-[1.5px] rounded-tr-xl ${
              isScanning ? 'border-primary/90' : 'border-primary/55'
            }`}
          />
          <div
            className={`absolute bottom-0 left-0 w-8 h-8 border-b-[1.5px] border-l-[1.5px] rounded-bl-xl ${
              isScanning ? 'border-primary/90' : 'border-primary/55'
            }`}
          />
          <div
            className={`absolute bottom-0 right-0 w-8 h-8 border-b-[1.5px] border-r-[1.5px] rounded-br-xl ${
              isScanning ? 'border-primary/90' : 'border-primary/55'
            }`}
          />
          {isScanning && (
            <div className="absolute inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-primary to-transparent animate-scan-line" />
          )}
        </div>
      </div>

      {/* Camera hardware chips (torch / zoom - only shown when device supports them) */}
      {!isScanning && (cameraCaps?.hasTorch || cameraCaps?.hasZoom) && (
        <div className="absolute bottom-36 left-1/2 -translate-x-1/2 flex items-center gap-2 pointer-events-auto">
          {cameraCaps.hasZoom && (
            <button
              type="button"
              onClick={cameraCaps.toggleZoom}
              className="px-3 py-1.5 rounded-full warm-glass text-xs font-mono text-[var(--text)] active:scale-95 transition-all"
            >
              {cameraCaps.zoom.toFixed(1).replace('.0', '')}x
            </button>
          )}
          {cameraCaps.hasTorch && (
            <button
              type="button"
              onClick={cameraCaps.toggleTorch}
              aria-label="Flashlight"
              className={`p-2 rounded-full warm-glass active:scale-95 transition-all ${
                cameraCaps.torchOn ? 'text-gYellow border-gYellow/40' : 'text-[var(--text)]'
              }`}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
            </button>
          )}
        </div>
      )}

      {/* Shutter + upload */}
      <div className="absolute bottom-12 left-0 right-0 flex items-center justify-center pb-safe pointer-events-auto">
        <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={handleFileChange} />

        <button
          onClick={onScan}
          disabled={isScanning}
          aria-label={copy.tapToTranslate}
          className={`relative flex items-center justify-center rounded-full transition-all duration-300 z-10 ${
            isScanning ? 'w-16 h-16 scale-95 cursor-wait' : 'w-20 h-20 hover:scale-105 active:scale-95'
          }`}
        >
          <div
            className={`absolute inset-0 rounded-full border-[3px] transition-colors duration-300 ${
              isScanning ? 'border-primary/40' : 'border-primary'
            }`}
          />
          <div
            className={`rounded-full transition-all duration-300 ${
              isScanning ? 'w-8 h-8 bg-primary/60' : 'w-16 h-16 bg-[var(--text)]/90'
            }`}
          />
          {!isScanning && <div className="absolute inset-0 rounded-full animate-glow-pulse" />}
        </button>

        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={isScanning}
          aria-label={copy.uploadPhoto}
          className={`absolute right-8 sm:right-16 p-3.5 rounded-full warm-glass text-[var(--text)] hover:border-primary/30 transition-all duration-300 active:scale-95 ${
            isScanning ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
        </button>

        <p className="absolute -bottom-7 text-center text-xs font-medium text-secondary/80 tracking-wide w-full px-4 truncate">
          {isScanning ? copy.readingJapanese : copy.tapToTranslate}
        </p>
      </div>
    </>
  );
};

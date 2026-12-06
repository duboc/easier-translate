import React, { useState } from 'react';
import { DetectedRegion, SpotlightRegion, TargetLang } from '../types';
import { t } from '../utils/i18n';
import { playJapaneseAudio } from '../utils/tts';

interface VisualStageProps {
  imageSrc: string;
  regions?: DetectedRegion[];
  spotlight?: SpotlightRegion | null;
  targetLang: TargetLang;
  interactive?: boolean;
  maxHeightClass?: string;
  onSelectRegion?: (region: DetectedRegion) => void;
  onExpand?: () => void;
}

function boxStyle(box: [number, number, number, number]): React.CSSProperties {
  const [ymin, xmin, ymax, xmax] = box;
  return {
    top: `${ymin / 10}%`,
    left: `${xmin / 10}%`,
    height: `${Math.max(2, (ymax - ymin) / 10)}%`,
    width: `${Math.max(2, (xmax - xmin) / 10)}%`,
  };
}

/**
 * Pixel-accurate photo stage that renders detected Japanese text regions and the
 * live tutor's active spotlight aligned to the exact rendered image bounds.
 */
export const VisualStage: React.FC<VisualStageProps> = ({
  imageSrc,
  regions = [],
  spotlight,
  targetLang,
  interactive = true,
  maxHeightClass = 'max-h-full',
  onSelectRegion,
  onExpand,
}) => {
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const copy = t(targetLang);

  const selectedRegion = regions.find((r) => r.id === selectedId) || null;

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-black/95 overflow-hidden select-none">
      {/* Aspect-locked wrapper so percentage bounding boxes align 1:1 with image pixels */}
      <div
        className={`relative inline-flex items-center justify-center max-w-full ${maxHeightClass}`}
        style={naturalSize ? { aspectRatio: `${naturalSize.w} / ${naturalSize.h}` } : undefined}
      >
        <img
          src={imageSrc}
          alt={copy.photoStage}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth && img.naturalHeight) {
              setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
            }
          }}
          className={`block max-w-full ${maxHeightClass} w-full h-full object-contain`}
        />

        {/* Detected bounding boxes */}
        {naturalSize &&
          regions.map((region) => {
            const isSelected = selectedId === region.id;
            return (
              <button
                key={region.id}
                type="button"
                disabled={!interactive}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedId(isSelected ? null : region.id);
                  onSelectRegion?.(region);
                }}
                style={boxStyle(region.box_2d)}
                aria-label={`${region.japanese}: ${region.translation}`}
                className={`absolute rounded-md transition-all cursor-pointer focus:outline-none ${
                  isSelected
                    ? 'border-2 border-gYellow bg-gYellow/20 shadow-[0_0_16px_rgba(251,188,4,0.45)] z-20'
                    : 'border border-primary/60 bg-primary/10 hover:bg-primary/20 hover:border-primary z-10'
                }`}
              />
            );
          })}

        {/* Active tutor/user spotlight box */}
        {naturalSize && spotlight && (
          <div
            style={boxStyle(spotlight.box_2d)}
            className="absolute z-30 rounded-lg border-2 border-gYellow bg-gYellow/15 shadow-[0_0_24px_rgba(251,188,4,0.65)] pointer-events-none animate-pulse"
          >
            <div className="absolute -top-7 left-0 whitespace-nowrap max-w-[220px] truncate px-2 py-0.5 rounded-full bg-black/90 border border-gYellow/70 text-[11px] text-white shadow-lg flex items-center gap-1.5">
              <span className="font-jp font-medium text-gYellow">{spotlight.japanese}</span>
              <span className="text-white/80 truncate">{spotlight.meaning}</span>
            </div>
          </div>
        )}
      </div>

      {/* Expand button */}
      {onExpand && (
        <button
          type="button"
          onClick={onExpand}
          aria-label={copy.expandPhoto}
          className="absolute top-2 right-2 z-30 p-2 rounded-full bg-black/70 border border-white/15 text-white/80 hover:text-white active:scale-95 transition-all"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"
            />
          </svg>
        </button>
      )}

      {/* Subtle tap hint when regions exist and nothing is selected */}
      {interactive && regions.length > 0 && !selectedRegion && !spotlight && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 px-2.5 py-1 rounded-full bg-black/70 border border-white/10 text-[10px] font-mono text-white/75 pointer-events-none whitespace-nowrap">
          {copy.regionsHint} ({regions.length})
        </div>
      )}

      {/* Selected region inline mini-bar when used standalone without external handler */}
      {selectedRegion && !onSelectRegion && (
        <div className="absolute bottom-2 inset-x-3 z-30 warm-glass rounded-2xl px-3 py-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-jp text-xs text-white truncate">
              {selectedRegion.japanese}
              {selectedRegion.reading && (
                <span className="font-sans text-secondary ml-1.5">({selectedRegion.reading})</span>
              )}
            </p>
            <p className="text-xs text-primary truncate">{selectedRegion.translation}</p>
          </div>
          <button
            type="button"
            onClick={() => playJapaneseAudio(selectedRegion.japanese)}
            aria-label={copy.listenJp}
            className="p-2 rounded-full bg-white/10 text-white hover:text-primary shrink-0"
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
        </div>
      )}
    </div>
  );
};

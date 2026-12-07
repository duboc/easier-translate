import React, { useEffect, useState } from 'react';
import { DetectedRegion, SpotlightRegion, TargetLang } from '../types';
import { t } from '../utils/i18n';
import { playJapaneseAudio } from '../utils/tts';

interface VisualStageProps {
  imageSrc: string;
  regions?: DetectedRegion[];
  spotlight?: SpotlightRegion | null;
  targetLang: TargetLang;
  interactive?: boolean;
  showHint?: boolean;
  maxHeightClass?: string;
  onSelectRegion?: (region: DetectedRegion) => void;
  onExpand?: () => void;
}

function boxStyle(box: [number, number, number, number]): React.CSSProperties {
  const [ymin, xmin, ymax, xmax] = box;
  return {
    top: `${ymin / 10}%`,
    left: `${xmin / 10}%`,
    height: `${Math.max(2.4, (ymax - ymin) / 10)}%`,
    width: `${Math.max(2.4, (xmax - xmin) / 10)}%`,
  };
}

function formatIndex(i: number): string {
  return String(i + 1).padStart(2, '0');
}

/**
 * Cartographic photo stage: aligns numbered coordinate pins (01, 02...) and a museum
 * spotlight focus mask 1:1 with the rendered pixel bounds of the captured photo.
 */
export const VisualStage: React.FC<VisualStageProps> = ({
  imageSrc,
  regions = [],
  spotlight,
  targetLang,
  interactive = true,
  showHint = true,
  maxHeightClass = 'max-h-full',
  onSelectRegion,
  onExpand,
}) => {
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const copy = t(targetLang);

  // Reset local selection whenever the photo changes.
  useEffect(() => {
    setSelectedId(null);
  }, [imageSrc]);

  const controlledSpotlight = spotlight !== undefined;
  const activeId = controlledSpotlight ? spotlight?.id ?? null : selectedId;
  const selectedRegion = regions.find((r) => r.id === activeId) || null;
  const spotBox = spotlight?.box_2d;

  // Smart edge-aware positioning for spotlight pill so it never clips near top/right edges.
  const pillBelow = Boolean(spotBox && spotBox[0] < 180);
  const pillAlignRight = Boolean(spotBox && spotBox[1] > 520);

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-canvas overflow-hidden select-none">
      {/* Aspect-locked wrapper so bounding coordinates align 1:1 with image pixels */}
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

        {/* Museum spotlight dimming mask around active region so highlighted kanji pops */}
        {naturalSize && spotBox && (
          <svg
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="absolute inset-0 w-full h-full z-20 pointer-events-none transition-opacity duration-200"
          >
            <path
              fill="rgba(13, 17, 23, 0.56)"
              fillRule="evenodd"
              d={`M0 0 H1000 V1000 H0 Z M${spotBox[1]} ${spotBox[0]} H${spotBox[3]} V${spotBox[2]} H${spotBox[1]} Z`}
            />
          </svg>
        )}

        {/* Numbered coordinate pins for detected Japanese blocks */}
        {naturalSize &&
          regions.map((region, index) => {
            const isSelected = activeId === region.id;
            const nearTop = region.box_2d[0] < 55;
            const nearLeft = region.box_2d[1] < 55;
            const pinPos = `${nearTop ? 'top-1' : '-top-2.5'} ${nearLeft ? 'left-1' : '-left-2.5'}`;
            return (
              <button
                key={region.id}
                type="button"
                disabled={!interactive}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!controlledSpotlight) {
                    setSelectedId(isSelected ? null : region.id);
                  }
                  onSelectRegion?.(region);
                }}
                style={boxStyle(region.box_2d)}
                aria-label={`${formatIndex(index)} ${region.japanese}: ${region.translation}`}
                className={`absolute min-w-[28px] min-h-[28px] rounded-lg transition-all duration-200 cursor-pointer ${
                  isSelected
                    ? 'border-2 border-stamp bg-stamp/15 z-30'
                    : 'border border-primary/70 bg-primary/10 hover:bg-primary/20 hover:border-primary z-10'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute ${pinPos} px-1.5 py-0.5 rounded-md font-mono text-xs leading-none tabular-nums font-medium shadow-md ${
                    isSelected
                      ? 'bg-stamp text-canvas'
                      : 'bg-surface-low/95 text-primary border border-primary/40'
                  }`}
                >
                  {formatIndex(index)}
                </span>
              </button>
            );
          })}

        {/* Active tutor/user spotlight frame with corner ticks and edge-clamped label */}
        {naturalSize && spotlight && (
          <div
            style={boxStyle(spotlight.box_2d)}
            className="absolute z-30 rounded-lg border-2 border-stamp pointer-events-none animate-fade-in"
          >
            <span className="absolute -top-1 -left-1 w-2.5 h-2.5 border-t-2 border-l-2 border-stamp rounded-tl-sm" />
            <span className="absolute -top-1 -right-1 w-2.5 h-2.5 border-t-2 border-r-2 border-stamp rounded-tr-sm" />
            <span className="absolute -bottom-1 -left-1 w-2.5 h-2.5 border-b-2 border-l-2 border-stamp rounded-bl-sm" />
            <span className="absolute -bottom-1 -right-1 w-2.5 h-2.5 border-b-2 border-r-2 border-stamp rounded-br-sm" />

            {(spotlight.japanese || spotlight.meaning) && (
              <div
                className={`absolute ${pillBelow ? 'top-full mt-2' : '-top-9'} ${
                  pillAlignRight ? 'right-0' : 'left-0'
                } whitespace-nowrap max-w-[220px] truncate px-2.5 py-1 rounded-full bg-surface-low ring-1 ring-inset ring-stamp/70 text-xs text-ink shadow-lg flex items-center gap-2`}
              >
                {spotlight.japanese && (
                  <span className="font-jp font-medium text-stamp">{spotlight.japanese}</span>
                )}
                {spotlight.meaning && (
                  <span className="text-ink/90 truncate">{spotlight.meaning}</span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Expand photo button */}
      {onExpand && (
        <button
          type="button"
          onClick={onExpand}
          aria-label={copy.expandPhoto}
          className="absolute top-3 right-3 z-30 w-10 h-10 rounded-full tonal-bar text-ink/90 hover:text-ink hover:bg-surface-high flex items-center justify-center gm3-pill"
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

      {/* Calm tap hint when coordinates exist */}
      {showHint && interactive && regions.length > 0 && !selectedRegion && !spotlight && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full tonal-bar text-xs text-secondary pointer-events-none whitespace-nowrap tabular-nums">
          {copy.regionsHint} ({regions.length})
        </div>
      )}

      {/* Standalone fallback selection readout */}
      {selectedRegion && !onSelectRegion && (
        <div className="absolute bottom-3 inset-x-3 z-30 tonal-sheet rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-jp text-sm text-ink truncate">
              {selectedRegion.japanese}
              {selectedRegion.reading && (
                <span className="font-mono text-xs text-stamp ml-2">{selectedRegion.reading}</span>
              )}
            </p>
            <p className="text-xs text-primary truncate">{selectedRegion.translation}</p>
          </div>
          <button
            type="button"
            onClick={() => playJapaneseAudio(selectedRegion.japanese)}
            aria-label={copy.listenJp}
            className="w-10 h-10 rounded-full bg-surface-high text-ink hover:text-primary flex items-center justify-center shrink-0 gm3-pill"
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

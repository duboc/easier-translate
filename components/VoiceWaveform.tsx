import React, { useEffect, useRef } from 'react';

interface VoiceWaveformProps {
  active: boolean;
  getLevel: () => number;
  tone?: 'primary' | 'error' | 'stamp';
  className?: string;
}

const BAR_WEIGHTS = [0.55, 0.85, 1.0, 0.82, 0.52];

/**
 * 60fps audio-reactive 5-bar waveform that reads RMS amplitude directly from a Web Audio
 * AnalyserNode and updates GPU-composited scaleY transforms without React re-renders.
 */
export const VoiceWaveform: React.FC<VoiceWaveformProps> = ({
  active,
  getLevel,
  tone = 'primary',
  className = '',
}) => {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    if (!active) {
      barRefs.current.forEach((el) => {
        if (el) el.style.transform = 'scaleY(0.24)';
      });
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      barRefs.current.forEach((el, idx) => {
        if (el) el.style.transform = `scaleY(${0.35 + BAR_WEIGHTS[idx] * 0.35})`;
      });
      return;
    }

    let rafId = 0;
    let phase = 0;

    const tick = () => {
      phase += 0.14;
      const rms = getLevel();
      const base = Math.max(0.18, rms);
      barRefs.current.forEach((el, i) => {
        if (!el) return;
        const ripple = 0.72 + 0.28 * Math.sin(phase + i * 1.15);
        const scale = Math.max(0.2, Math.min(1, base * BAR_WEIGHTS[i] * ripple + 0.14));
        el.style.transform = `scaleY(${scale.toFixed(3)})`;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, getLevel]);

  const colorClass =
    tone === 'error' ? 'bg-error' : tone === 'stamp' ? 'bg-stamp' : 'bg-primary';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center gap-[3px] h-4 ${className}`}
    >
      {BAR_WEIGHTS.map((_, i) => (
        <span
          key={i}
          ref={(el) => {
            barRefs.current[i] = el;
          }}
          style={{ transform: 'scaleY(0.24)' }}
          className={`w-[3px] h-full rounded-full origin-center transition-colors duration-150 ${colorClass}`}
        />
      ))}
    </span>
  );
};

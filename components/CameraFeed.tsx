import React, { useEffect, useRef, useState } from 'react';
import { DetectedRegion, SpotlightRegion, TargetLang } from '../types';
import { VisualStage } from './VisualStage';
import { t } from '../utils/i18n';

export interface CameraCapabilities {
  hasTorch: boolean;
  torchOn: boolean;
  toggleTorch: () => void;
  hasZoom: boolean;
  zoom: number;
  toggleZoom: () => void;
}

interface CameraFeedProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  frozenImage?: string | null;
  paused?: boolean;
  regions?: DetectedRegion[];
  spotlight?: SpotlightRegion | null;
  targetLang: TargetLang;
  onSelectRegion?: (region: DetectedRegion) => void;
  onCapabilitiesChange?: (caps: CameraCapabilities) => void;
}

export const CameraFeed: React.FC<CameraFeedProps> = ({
  videoRef,
  frozenImage,
  paused = false,
  regions = [],
  spotlight = null,
  targetLang,
  onSelectRegion,
  onCapabilitiesChange,
}) => {
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const torchRef = useRef(false);
  const zoomRef = useRef(1);
  const zoomCapsRef = useRef<{ min: number; max: number } | null>(null);
  const copy = t(targetLang);

  // Stop the camera stream whenever paused (viewing frozen result, history, or chat) to save phone battery.
  useEffect(() => {
    if (paused) {
      if (trackRef.current) {
        trackRef.current.stop();
        trackRef.current = null;
      }
      if (videoRef.current?.srcObject) {
        (videoRef.current.srcObject as MediaStream).getTracks().forEach((tr) => tr.stop());
        videoRef.current.srcObject = null;
      }
      torchRef.current = false;
      return;
    }

    let cancelled = false;
    let activeStream: MediaStream | null = null;

    const emitCaps = (hasTorch: boolean, hasZoom: boolean) => {
      onCapabilitiesChange?.({
        hasTorch,
        torchOn: torchRef.current,
        toggleTorch: () => {
          const track = trackRef.current;
          if (!track || !hasTorch) return;
          const next = !torchRef.current;
          (track as any)
            .applyConstraints({ advanced: [{ torch: next }] })
            .then(() => {
              torchRef.current = next;
              emitCaps(hasTorch, hasZoom);
            })
            .catch(() => {});
        },
        hasZoom,
        zoom: zoomRef.current,
        toggleZoom: () => {
          const track = trackRef.current;
          const zc = zoomCapsRef.current;
          if (!track || !zc) return;
          const next = zoomRef.current < 1.5 ? Math.min(2, zc.max) : Math.max(1, zc.min);
          (track as any)
            .applyConstraints({ advanced: [{ zoom: next }] })
            .then(() => {
              zoomRef.current = next;
              emitCaps(hasTorch, hasZoom);
            })
            .catch(() => {});
        },
      });
    };

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setHasPermission(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        activeStream = stream;
        const videoTrack = stream.getVideoTracks()[0] || null;
        trackRef.current = videoTrack;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          setHasPermission(true);
        }

        const rawCaps: any = typeof videoTrack?.getCapabilities === 'function' ? videoTrack.getCapabilities() : {};
        const hasTorch = Boolean(rawCaps.torch);
        const hasZoom = Boolean(rawCaps.zoom && rawCaps.zoom.max > rawCaps.zoom.min + 0.2);
        zoomCapsRef.current = hasZoom ? { min: rawCaps.zoom.min, max: rawCaps.zoom.max } : null;
        zoomRef.current = 1;
        torchRef.current = false;
        emitCaps(hasTorch, hasZoom);
      } catch {
        if (!cancelled) setHasPermission(false);
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      if (activeStream) activeStream.getTracks().forEach((tr) => tr.stop());
      trackRef.current = null;
      if (videoRef.current?.srcObject) {
        (videoRef.current.srcObject as MediaStream).getTracks().forEach((tr) => tr.stop());
        videoRef.current.srcObject = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, videoRef]);

  const handleCanPlay = () => {
    videoRef.current?.play().catch(() => {});
  };

  if (frozenImage) {
    return (
      <div className="absolute inset-0 w-full h-full bg-black">
        <VisualStage
          imageSrc={frozenImage}
          regions={regions}
          spotlight={spotlight}
          targetLang={targetLang}
          onSelectRegion={onSelectRegion}
        />
        <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/65 to-transparent pointer-events-none" />
      </div>
    );
  }

  if (hasPermission === false) {
    return (
      <div className="flex items-center justify-center w-full h-full bg-[var(--bg)] text-[var(--text)] p-8 text-center">
        <div className="max-w-xs">
          <div className="w-16 h-16 rounded-full border border-primary/20 flex items-center justify-center mx-auto mb-6">
            <svg className="w-8 h-8 text-primary/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"
              />
            </svg>
          </div>
          <h2 className="font-serif text-2xl mb-3">{copy.cameraNeededTitle}</h2>
          <p className="text-sm text-secondary leading-relaxed">{copy.cameraNeededBody}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 w-full h-full bg-black touch-none">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        onLoadedMetadata={handleCanPlay}
        className="absolute top-0 left-0 w-full h-full object-cover"
      />
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/90 to-transparent pointer-events-none" />
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/60 to-transparent pointer-events-none" />
    </div>
  );
};

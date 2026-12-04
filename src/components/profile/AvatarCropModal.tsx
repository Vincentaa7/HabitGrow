// src/components/profile/AvatarCropModal.tsx
'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  AVATAR_CROP_VIEWPORT_PX,
  AvatarCropParams,
  computeAvatarDrawRect,
} from '@/lib/utils/avatar-compress';
import { cn } from '@/lib/utils';
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Move,
  Check,
  Loader2,
} from 'lucide-react';

interface AvatarCropModalProps {
  file: File | null;
  isSubmitting: boolean;
  onCancel: () => void;
  onConfirm: (file: File, crop: AvatarCropParams) => Promise<void>;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.15;

export function AvatarCropModal({
  file,
  isSubmitting,
  onCancel,
  onConfirm,
}: AvatarCropModalProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const dragStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originOffsetX: number;
    originOffsetY: number;
  } | null>(null);

  // Create and cleanly revoke object URL whenever selected file changes
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      setNaturalSize(null);
      return;
    }

    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    setNaturalSize(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  // Lock body scroll & support Escape key while modal is open
  useEffect(() => {
    if (!file) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [file, isSubmitting, onCancel]);

  const drawRect = useMemo(() => {
    if (!naturalSize) return null;
    return computeAvatarDrawRect(
      naturalSize.width,
      naturalSize.height,
      zoom,
      offset.x,
      offset.y,
      AVATAR_CROP_VIEWPORT_PX
    );
  }, [naturalSize, zoom, offset.x, offset.y]);

  if (!file || !previewUrl) return null;

  const applyZoom = (nextZoomRaw: number) => {
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(nextZoomRaw.toFixed(3))));
    if (!naturalSize) {
      setZoom(nextZoom);
      return;
    }

    // Scale pan offset smoothly with zoom ratio and clamp inside valid image bounds
    const ratio = nextZoom / zoom;
    const clamped = computeAvatarDrawRect(
      naturalSize.width,
      naturalSize.height,
      nextZoom,
      offset.x * ratio,
      offset.y * ratio,
      AVATAR_CROP_VIEWPORT_PX
    );
    setZoom(nextZoom);
    setOffset({ x: clamped.clampedOffsetX, y: clamped.clampedOffsetY });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!naturalSize || isSubmitting) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originOffsetX: drawRect?.clampedOffsetX ?? offset.x,
      originOffsetY: drawRect?.clampedOffsetY ?? offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !naturalSize) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    const clamped = computeAvatarDrawRect(
      naturalSize.width,
      naturalSize.height,
      zoom,
      drag.originOffsetX + dx,
      drag.originOffsetY + dy,
      AVATAR_CROP_VIEWPORT_PX
    );
    setOffset({ x: clamped.clampedOffsetX, y: clamped.clampedOffsetY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStartRef.current = null;
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.12 : -0.12;
    applyZoom(zoom + delta);
  };

  const handleReset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleSave = async () => {
    if (!file || !naturalSize || isSubmitting) return;
    await onConfirm(file, {
      zoom,
      offsetX: drawRect?.clampedOffsetX ?? offset.x,
      offsetY: drawRect?.clampedOffsetY ?? offset.y,
      viewportSize: AVATAR_CROP_VIEWPORT_PX,
    });
  };

  const zoomPercent = Math.round(zoom * 100);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="avatar-crop-title"
    >
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-[#1e293b] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-[#1e293b]">
          <div>
            <h3 id="avatar-crop-title" className="text-base font-extrabold text-slate-900 dark:text-white">
              Atur Foto Profil
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Geser untuk mengatur posisi &amp; perbesar sesuai keinginanmu
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1e293b] transition cursor-pointer disabled:opacity-40"
            aria-label="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Crop Stage */}
        <div className="p-6 space-y-5">
          <div className="flex flex-col items-center">
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={handleWheel}
              style={{
                width: `${AVATAR_CROP_VIEWPORT_PX}px`,
                height: `${AVATAR_CROP_VIEWPORT_PX}px`,
              }}
              className={cn(
                'relative overflow-hidden rounded-2xl bg-slate-900 select-none touch-none border border-slate-300 dark:border-slate-700 shadow-inner',
                isDragging ? 'cursor-grabbing' : 'cursor-grab'
              )}
            >
              {/* Source Image Positioned with Pixel-Exact Math */}
              <img
                src={previewUrl}
                alt="Pratinjau foto profil"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  setNaturalSize({
                    width: img.naturalWidth || img.width,
                    height: img.naturalHeight || img.height,
                  });
                }}
                style={
                  drawRect
                    ? {
                        width: `${drawRect.renderedWidth}px`,
                        height: `${drawRect.renderedHeight}px`,
                        maxWidth: 'none',
                        maxHeight: 'none',
                        transform: `translate(${drawRect.imgLeft}px, ${drawRect.imgTop}px)`,
                      }
                    : { opacity: 0 }
                }
                className="pointer-events-none block will-change-transform"
              />

              {/* Circular Spotlight Mask */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/90 dark:ring-[#aff33e]/90"
                style={{
                  boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.58)',
                }}
              />

              {/* Subtle Center Guide Lines while Dragging */}
              {isDragging && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/30" />
                  <div className="absolute top-1/2 left-0 right-0 h-px bg-white/30" />
                </div>
              )}
            </div>

            <div className="mt-2.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <Move className="w-3.5 h-3.5 text-emerald-500 dark:text-[#aff33e]" />
              <span>Seret foto untuk menggeser &middot; Scroll / slider untuk zoom</span>
            </div>
          </div>

          {/* Zoom Controls */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#1e293b]/50 border border-slate-200/80 dark:border-[#1e293b] space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                Perbesaran ({zoomPercent}%)
              </span>
              <button
                type="button"
                disabled={isSubmitting || (zoom === 1 && offset.x === 0 && offset.y === 0)}
                onClick={handleReset}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-[#aff33e] disabled:opacity-40 transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={isSubmitting || zoom <= MIN_ZOOM}
                onClick={() => applyZoom(zoom - ZOOM_STEP)}
                className="p-1.5 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500 dark:hover:border-[#aff33e] disabled:opacity-40 transition cursor-pointer"
                title="Perkecil (Zoom Out)"
                aria-label="Perkecil"
              >
                <ZoomOut className="w-4 h-4" />
              </button>

              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.01}
                value={zoom}
                disabled={isSubmitting}
                onChange={(e) => applyZoom(parseFloat(e.target.value))}
                aria-label="Atur skala zoom foto profil"
                className="flex-1 h-2 rounded-full accent-emerald-600 dark:accent-[#aff33e] cursor-pointer"
              />

              <button
                type="button"
                disabled={isSubmitting || zoom >= MAX_ZOOM}
                onClick={() => applyZoom(zoom + ZOOM_STEP)}
                className="p-1.5 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500 dark:hover:border-[#aff33e] disabled:opacity-40 transition cursor-pointer"
                title="Perbesar (Zoom In)"
                aria-label="Perbesar"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onCancel}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#1e293b] text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1e293b] transition cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={isSubmitting || !naturalSize}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 dark:bg-[#aff33e] dark:hover:bg-[#9de62e] text-white dark:text-[#0f172a] text-xs font-extrabold shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4 stroke-[2.5]" />
                  <span>Simpan Foto</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

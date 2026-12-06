'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { UPLOAD_JPEG_QUALITY, UPLOAD_MAX_EDGE } from '@/lib/images/normalize-client';
import { markNormalized } from '@/lib/images/normalized-mark';

export type CameraState = 'idle' | 'starting' | 'live' | 'denied' | 'unsupported';
export type CameraFacing = 'environment' | 'user';

export interface UseCamera {
  videoRef: RefObject<HTMLVideoElement | null>;
  state: CameraState;
  facing: CameraFacing;
  flip: () => void;
  /** The current frame as JPEG (long edge at most UPLOAD_MAX_EDGE), named foto-<timestamp>.jpg. */
  capture: () => Promise<File>;
}

/** True where the page can ask for a camera at all (needs HTTPS or localhost). */
export function cameraSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/**
 * Live camera stream while `active`. Every track is stopped when `active` turns false, the camera flips or the
 * component unmounts, so the camera light goes off with the dialog.
 */
export function useCamera(active: boolean): UseCamera {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [state, setState] = useState<CameraState>('idle');
  const [facing, setFacing] = useState<CameraFacing>('environment');
  const lastStamp = useRef(0);

  useEffect(() => {
    if (!active) {
      setState('idle');
      return;
    }
    if (!cameraSupported()) {
      setState('unsupported');
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    setState('starting');
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 2048 }, height: { ideal: 1536 } }, audio: false })
      .then(async (opened) => {
        if (cancelled) { opened.getTracks().forEach((t) => t.stop()); return; }
        stream = opened;
        // Permission revoked, another app took the camera, system interruption: the picture is frozen, so leave `live`.
        opened.getTracks().forEach((t) => t.addEventListener('ended', () => { if (!cancelled) setState('denied'); }));
        const video = videoRef.current;
        if (video) {
          video.srcObject = opened;
          await video.play().catch(() => undefined);
        }
        if (!cancelled) setState('live');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : '';
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unsupported');
      });
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
      // The element at cleanup time is the one that shows this stream; the ref is meant to be read late.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, [active, facing]);

  const flip = useCallback(() => setFacing((f) => (f === 'environment' ? 'user' : 'environment')), []);

  const capture = useCallback(async (): Promise<File> => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) throw new Error('Kamera ist noch nicht bereit');
    const scale = Math.min(1, UPLOAD_MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Foto konnte nicht aufgenommen werden');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', UPLOAD_JPEG_QUALITY));
      if (!blob) throw new Error('Foto konnte nicht aufgenommen werden');
      // Two shots in the same millisecond must not share a name.
      lastStamp.current = Math.max(Date.now(), lastStamp.current + 1);
      return markNormalized(new File([blob], `foto-${lastStamp.current}.jpg`, { type: 'image/jpeg' }));
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }, []);

  return { videoRef, state, facing, flip, capture };
}

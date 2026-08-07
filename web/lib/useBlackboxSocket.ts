'use client';

import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import type { TraceSummary } from './api';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3011';
const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? '';

export interface SocketHandlers {
  onTrace?: (trace: TraceSummary) => void;
  onTraceUpdated?: (trace: TraceSummary) => void;
  onStatusChange?: (connected: boolean) => void;
}

export function useBlackboxSocket(targetId: string | null, handlers: SocketHandlers) {
  const current = useRef(handlers);
  current.current = handlers;

  useEffect(() => {
    if (!targetId) return;

    const socket = io(API_URL, {
      transports: ['websocket'],
      query: API_KEY ? { targetId, apiKey: API_KEY } : { targetId },
    });

    socket.on('connect', () => current.current.onStatusChange?.(true));
    socket.on('disconnect', () => current.current.onStatusChange?.(false));
    socket.on('connect_error', () => current.current.onStatusChange?.(false));
    socket.on('trace:new', (trace: TraceSummary) => current.current.onTrace?.(trace));
    socket.on('trace:updated', (trace: TraceSummary) => current.current.onTraceUpdated?.(trace));

    return () => {
      socket.disconnect();
      current.current.onStatusChange?.(false);
    };
  }, [targetId]);
}

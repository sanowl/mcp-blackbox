'use client';

import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import type { Trace } from './api';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3011';
const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? '';

export function useBlackboxSocket(onTrace: (trace: Trace) => void) {
  const onTraceRef = useRef(onTrace);
  onTraceRef.current = onTrace;

  useEffect(() => {
    const socket = io(API_URL, {
      transports: ['websocket'],
      query: API_KEY ? { apiKey: API_KEY } : undefined,
    });
    socket.on('trace:new', (trace: Trace) => onTraceRef.current(trace));
    return () => {
      socket.disconnect();
    };
  }, []);
}

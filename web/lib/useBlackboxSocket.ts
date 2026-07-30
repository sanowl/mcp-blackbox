'use client';

import { useEffect } from 'react';
import { io } from 'socket.io-client';
import type { Trace } from './api';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3011';

export function useBlackboxSocket(onTrace: (trace: Trace) => void) {
  useEffect(() => {
    const socket = io(API_URL, { transports: ['websocket'] });
    socket.on('trace:new', onTrace);
    return () => {
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

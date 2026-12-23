import { useEffect, useRef, useState } from 'react';

export function useRealtime(onEvent: (eventName: string) => void): boolean {
  const [connected, setConnected] = useState(false);
  const cbRef = useRef(onEvent);
  cbRef.current = onEvent;

  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      if (closed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const configured = import.meta.env.VITE_WS_URL as string | undefined;
      const url = configured
        ? `${configured}?rooms=global`
        : `${protocol}//${window.location.host}/ws?rooms=global`;

      ws = new WebSocket(url);
      ws.onopen = () => {
        if (!closed) setConnected(true);
      };
      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(String(msg.data)) as { event?: string };
          if (parsed.event && parsed.event !== 'system.connected') {
            cbRef.current(parsed.event);
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onclose = () => {
        if (!closed) {
          setConnected(false);
          retryTimer = setTimeout(connect, 2000);
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
    }

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);

  return connected;
}

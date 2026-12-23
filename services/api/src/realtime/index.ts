import { WebSocket, WebSocketServer } from 'ws';
import type { IncomingMessage, Server } from 'node:http';
import { createEventEnvelope } from '@rms/shared';
import type { RealtimeEventMap, RealtimeEventName } from '@rms/shared';

interface ClientConnection {
  ws: WebSocket;
  rooms: Set<string>;
}

export interface RealtimeHub {
  attach(server: Server): void;
  emit<K extends RealtimeEventName>(
    targetRooms: string[],
    event: K,
    payload: RealtimeEventMap[K],
    correlationId?: string,
  ): void;
  broadcastAll<K extends RealtimeEventName>(
    event: K,
    payload: RealtimeEventMap[K],
    correlationId?: string,
  ): void;
  clientCount(): number;
  close(): void;
}

export function createRealtimeHub(branchId: string): RealtimeHub {
  let wss: WebSocketServer | null = null;
  const clients = new Set<ClientConnection>();

  function attach(server: Server): void {
    wss = new WebSocketServer({ server, path: '/ws' });
    wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      const url = new URL(req.url ?? '/ws', 'http://localhost');
      const initialRooms = (url.searchParams.get('rooms') ?? '')
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean);

      const conn: ClientConnection = {
        ws,
        rooms: new Set(initialRooms.length ? initialRooms : ['global']),
      };
      clients.add(conn);

      ws.send(JSON.stringify({ event: 'system.connected', rooms: [...conn.rooms], emittedAt: new Date().toISOString() }));

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw)) as { action?: string; rooms?: string[] };
          if (msg.action === 'subscribe' && Array.isArray(msg.rooms)) {
            for (const r of msg.rooms) conn.rooms.add(r);
          } else if (msg.action === 'unsubscribe' && Array.isArray(msg.rooms)) {
            for (const r of msg.rooms) conn.rooms.delete(r);
          }
        } catch {
          // ignore malformed client messages
        }
      });

      ws.on('close', () => {
        clients.delete(conn);
      });
    });
  }

  function deliver(filterRooms: Set<string> | null, serialized: string): void {
    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (filterRooms === null || client.rooms.has('*') || client.rooms.has('global')) {
        client.ws.send(serialized);
        continue;
      }
      for (const room of filterRooms) {
        if (client.rooms.has(room)) {
          client.ws.send(serialized);
          break;
        }
      }
    }
  }

  return {
    attach,
    emit(targetRooms, event, payload, correlationId) {
      const envelope = createEventEnvelope(event, branchId, payload, correlationId);
      deliver(new Set(targetRooms), JSON.stringify(envelope));
    },
    broadcastAll(event, payload, correlationId) {
      const envelope = createEventEnvelope(event, branchId, payload, correlationId);
      deliver(null, JSON.stringify(envelope));
    },
    clientCount() {
      return clients.size;
    },
    close() {
      for (const client of clients) client.ws.close();
      wss?.close();
    },
  };
}

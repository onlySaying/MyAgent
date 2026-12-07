import 'reflect-metadata';
import { expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { ClientConnection } from './client-connection.js';
import { ConnectionHub } from './connection-hub.service.js';
import { MemoryEventBus } from './event-bus.js';

it('starts live delivery after each connection’s own replay or snapshot boundary', () => {
  const hub = new ConnectionHub(new MemoryEventBus());
  const clients = ['101-2', '101-4', undefined].map((liveAfter) => {
    const client = new ClientConnection({} as WebSocket, 'fixture');
    client.live = true;
    client.liveAfter = liveAfter;
    hub.add(client);
    return vi.spyOn(client, 'send').mockImplementation(() => undefined);
  });
  const ids = ['101-1', '101-2', '101-3', '101-4', '101-10', '102-0'];
  for (const id of ids) hub.deliver({ id, type: 'chat.status', data: {} });
  const delivered = clients.map((client) =>
    client.mock.calls.map((args) => args[3]),
  );
  expect(delivered).toEqual([ids.slice(2), ids.slice(4), ids]);
});

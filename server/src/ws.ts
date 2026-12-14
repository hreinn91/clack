import { MAX_MESSAGE_CHARS } from '../../shared/messageLimits.mts';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { ClientMessage, MessageDraft, ServerMessage, TerminalClientMessage, TerminalServerMessage } from '../../shared/protocol.ts';
import { devicesBus } from './devices.ts';
import { logBus } from './log.ts';
import { bus, isEffort, isPermissionMode, openSession } from './sessions.ts';
import type { LiveSession, Listener } from './sessions.ts';
import { getTerminal, terminalBus } from './terminal.ts';
import { usageBus } from './agents/bus.ts';
import { notes, prompts } from './notes.ts';
import { draftsBus } from './drafts.ts';
import { artifactsBus } from './artifacts.ts';
import { plansBus } from './planLibrary.ts';
import { isProvider } from './agents/registry.ts';


/** How many chats one page may have open at once; the oldest is let go past this. */
const MAX_OPEN = 4;

export function registerWs(app: FastifyInstance): void {
  const alive = new Map<WebSocket, boolean>();
  /** The device each socket was opened by, so signing a device out can close its connections. */
  const owners = new Map<WebSocket, string | null>();
  /** Connections with the log page open. */
  const logWatchers = new Set<Listener>();

  logBus.on('entry', (entry) => {
    for (const send of logWatchers) send({ t: 'log', entry });
  });

  bus.on('sessions_changed', () => {
    const data = JSON.stringify({ t: 'sessions_changed' } satisfies ServerMessage);
    for (const socket of alive.keys()) if (socket.readyState === socket.OPEN) socket.send(data);
  });

  usageBus.on('changed', (usage) => {
    const data = JSON.stringify({ t: 'usage', usage } satisfies ServerMessage);
    for (const socket of alive.keys()) if (socket.readyState === socket.OPEN) socket.send(data);
  });

  const broadcast = (msg: ServerMessage) => {
    const data = JSON.stringify(msg);
    for (const socket of alive.keys()) if (socket.readyState === socket.OPEN) socket.send(data);
  };
  for (const { collection, events } of [notes, prompts]) {
    events.on('changed', () => broadcast({ t: 'notes_changed', collection }));
    events.on('saved', (path: string, modified: number) => broadcast({ t: 'note_saved', collection, path, modified }));
  }
  artifactsBus.on('changed', (chatId: string, artifactId: string) => broadcast({ t: 'artifacts_changed', chatId, artifactId }));
  plansBus.on('changed', (id: string) => broadcast({ t: 'plans_changed', id }));
  draftsBus.on('changed', (sessionId: string, draft: MessageDraft | null, client: string) =>
    broadcast({ t: 'message_draft', sessionId, draft, client }),
  );

  terminalBus.on('changed', () => {
    const data = JSON.stringify({ t: 'terminals_changed' } satisfies ServerMessage);
    for (const socket of alive.keys()) if (socket.readyState === socket.OPEN) socket.send(data);
  });

  devicesBus.on('changed', () => broadcast({ t: 'devices_changed' }));

  // The page reads 4401 as "signed out" and goes back to the sign-in form.
  devicesBus.on('removed', (id) => {
    for (const [socket, owner] of owners) if (owner === id) socket.close(4401, 'Signed out');
  });

  devicesBus.on('paired', (by, name) => {
    const data = JSON.stringify({ t: 'paired', name } satisfies ServerMessage);
    for (const [socket, owner] of owners) if (owner === by && socket.readyState === socket.OPEN) socket.send(data);
  });

  // A phone that locks its screen can leave a half-open socket behind; drop those.
  setInterval(() => {
    for (const [socket, ok] of alive) {
      if (!ok) {
        socket.terminate();
        continue;
      }
      alive.set(socket, false);
      socket.ping();
    }
  }, 30_000).unref();

  app.get('/ws', { websocket: true }, (socket, req) => {
    owners.set(socket, req.device?.id ?? null);
    /**
     * The chats this page has open, oldest first: the one on screen, and the
     * one beside it when two are shown side by side.
     */
    const open = new Map<string, LiveSession>();
    /** For each chat being opened, which 'open' asked last; a 'close' meanwhile drops it. */
    const opening = new Map<string, number>();
    let openSeq = 0;

    const send: Listener = (msg) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
    };

    /** Lets go of one chat, or of all of them. */
    const leave = (sessionId?: string) => {
      for (const [id, session] of open) {
        if (sessionId !== undefined && id !== sessionId) continue;
        session.unsubscribe(send);
        open.delete(id);
      }
      if (sessionId !== undefined) opening.delete(sessionId);
      else opening.clear();
    };

    /** The session a message targets, provided this connection has it open. */
    const target = (sessionId: string): LiveSession => {
      const session = open.get(sessionId);
      if (!session) throw new Error('That session is not open on this connection.');
      return session;
    };

    const handle = async (msg: ClientMessage): Promise<void> => {
      switch (msg.t) {
        case 'open': {
          const seq = ++openSeq;
          opening.set(msg.sessionId, seq);
          const session = await openSession(msg.sessionId);
          // A newer 'open' for this chat overtook this one, or it was closed meanwhile.
          if (opening.get(msg.sessionId) !== seq) return;
          opening.delete(msg.sessionId);
          // Opened again: one subscription, moved to the end as the most recent.
          if (open.has(session.sessionId)) leave(session.sessionId);
          // A page shows two chats at once; more than a few means some were never closed.
          while (open.size >= MAX_OPEN) leave(open.keys().next().value!);
          open.set(session.sessionId, session);
          session.subscribe(send);
          send(session.snapshot());
          break;
        }
        case 'close':
          // Without a chat named, everything this page had open (as pages did before they could show two).
          leave(msg.sessionId);
          break;
        case 'prompt': {
          const text = typeof msg.text === 'string' ? msg.text.trim() : '';
          if (!text) return;
          if (text.length > MAX_MESSAGE_CHARS) throw new Error('That message is too long.');
          target(msg.sessionId).prompt(text);
          break;
        }
        case 'interrupt':
          await target(msg.sessionId).interrupt();
          break;
        case 'seen':
          target(msg.sessionId).seen();
          break;
        case 'permission':
          target(msg.sessionId).resolvePermission(msg.id, msg.decision, msg.answers);
          break;
        case 'mode':
          if (!isPermissionMode(msg.mode)) throw new Error('Unknown permission mode.');
          await target(msg.sessionId).setMode(msg.mode);
          break;
        case 'logs':
          if (msg.on) logWatchers.add(send);
          else logWatchers.delete(send);
          break;
        case 'config': {
          const model = msg.model ?? null;
          const effort = msg.effort ?? null;
          if (model !== null && (typeof model !== 'string' || !model || model.length > 100)) throw new Error('Unknown model.');
          if (effort !== null && !isEffort(effort)) throw new Error('Unknown effort level.');
          const session = target(msg.sessionId);
          const provider = isProvider(msg.provider) ? msg.provider : session.provider;
          await session.configure({ provider, model, effort });
          break;
        }
      }
    };

    alive.set(socket, true);
    socket.on('pong', () => alive.set(socket, true));

    socket.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      handle(msg).catch((err: unknown) => {
        send({
          t: 'error',
          message: err instanceof Error ? err.message : String(err),
          sessionId: 'sessionId' in msg ? msg.sessionId : undefined,
        });
      });
    });

    socket.on('close', () => {
      alive.delete(socket);
      owners.delete(socket);
      logWatchers.delete(send);
      leave();
    });
  });

  // Each terminal has a socket of its own: keystrokes go one way, the shell's output the other.
  app.get('/ws/term/:id', { websocket: true }, (socket, req) => {
    const shell = getTerminal((req.params as { id: string }).id);
    if (!shell) {
      // Tells the browser this terminal is gone for good, so it does not keep trying.
      socket.close(4404, 'No such terminal');
      return;
    }

    const send = (msg: TerminalServerMessage) => {
      if (socket.readyState !== socket.OPEN) return;
      socket.send(JSON.stringify(msg));
      if (msg.t === 'exit') socket.close(4404, 'The shell exited');
    };
    shell.attach(send);
    alive.set(socket, true);
    owners.set(socket, req.device?.id ?? null);
    socket.on('pong', () => alive.set(socket, true));

    socket.on('message', (raw) => {
      let msg: TerminalClientMessage;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.t === 'in' && typeof msg.data === 'string') shell.write(msg.data);
      else if (msg.t === 'resize') shell.resize(msg.cols, msg.rows);
    });

    socket.on('close', () => {
      alive.delete(socket);
      owners.delete(socket);
      shell.detach(send);
    });
  });
}

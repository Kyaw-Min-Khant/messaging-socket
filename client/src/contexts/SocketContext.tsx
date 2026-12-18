import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "./AuthContext";
import { seenRecently } from "../lib/presence";
import type { Friend } from "../types";

interface SocketContextValue {
  socket: Socket | null;
  onlineUsers: Map<string, boolean>;
  connected: boolean;
  /** Connected now, or last seen within the grace window. */
  isOnline: (friend: Friend) => boolean;
  /** Most recent last-seen time we know of, from messaging-service. */
  lastSeenOf: (friend: Friend) => string | undefined;
  /** Ask messaging-service for these users' presence; repeated on every reconnect. */
  requestPresence: (ids: string[]) => void;
}

type PresenceMap = Record<string, { isOnline: boolean; lastSeen?: string }>;

const SocketContext = createContext<SocketContextValue | null>(null);

export function SocketProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<Map<string, boolean>>(
    new Map(),
  );
  const [offlineAt, setOfflineAt] = useState<Map<string, number>>(new Map());
  const [now, setNow] = useState(() => Date.now());
  const watched = useRef<string[]>([]);

  // Re-evaluate presence periodically so the grace window expires on screen.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!user) return;

    // In production VITE_API_URL = https://host/v1/api — extract the origin.
    // In local dev (no VITE_API_URL) fall back to "/" so Vite proxy handles it.
    const apiUrl = import.meta.env.VITE_API_URL as string | undefined;
    const socketUrl = apiUrl ? new URL(apiUrl).origin : "/";

    // Default transport order (polling → upgrade to websocket). The gateway
    // proxies both: /socket.io as Express middleware for the polling
    // handshake, plus the raw "upgrade" event for the WebSocket itself.
    // Pinning to ["websocket"] here would mask a broken polling route and
    // locks out clients on networks that block raw WS.
    const s = io(socketUrl, {
      withCredentials: true,
    });

    s.on("connect", () => {
      setConnected(true);
      if (watched.current.length) s.emit("getPresence", { ids: watched.current });
    });
    s.on("presence", (p: PresenceMap) => {
      setOnlineUsers((prev) => {
        const next = new Map(prev);
        for (const [id, v] of Object.entries(p)) next.set(id, v.isOnline);
        return next;
      });
      setOfflineAt((prev) => {
        const next = new Map(prev);
        for (const [id, v] of Object.entries(p)) {
          const t = v.lastSeen ? Date.parse(v.lastSeen) : NaN;
          // Keep a newer live userOffline time over an older stored one.
          if (!isNaN(t) && t > (next.get(id) ?? 0)) next.set(id, t);
        }
        return next;
      });
    });
    s.on("disconnect", () => setConnected(false));
    s.on("userOnline", ({ id }: { id: string }) =>
      setOnlineUsers((prev) => new Map(prev).set(id, true)),
    );
    s.on("userOffline", ({ id }: { id: string }) => {
      setOnlineUsers((prev) => new Map(prev).set(id, false));
      setOfflineAt((prev) => new Map(prev).set(id, Date.now()));
    });

    setSocket(s);

    return () => {
      s.disconnect();
      setSocket(null);
      setConnected(false);
    };
  }, [user]);

  const requestPresence = useCallback(
    (ids: string[]) => {
      watched.current = ids;
      if (socket?.connected && ids.length) socket.emit("getPresence", { ids });
    },
    [socket],
  );

  const lastSeenOf = (friend: Friend) => {
    const t = offlineAt.get(friend.id);
    return t !== undefined ? new Date(t).toISOString() : undefined;
  };

  const isOnline = (friend: Friend) => {
    if (onlineUsers.get(friend.id)) return true;
    return seenRecently(lastSeenOf(friend), now);
  };

  return (
    <SocketContext.Provider value={{ socket, onlineUsers, connected, isOnline, lastSeenOf, requestPresence }}>
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error("useSocket must be used within SocketProvider");
  return ctx;
}

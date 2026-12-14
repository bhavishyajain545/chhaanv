"use client";

import { useCallback, useEffect, useState } from "react";
import { backend, backendConfigured } from "./backend";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

export type SessionState =
  | { status: "checking"; user: null }
  | { status: "out"; user: null }
  | { status: "unavailable"; user: null }
  | { status: "in"; user: SessionUser };

const listeners = new Set<() => void>();
/** Tell every mounted useSession to re-read the session (after sign-in or sign-out). */
export function notifySessionChanged() {
  listeners.forEach((fn) => fn());
}

export function useSession(): SessionState & { refresh: () => void } {
  const [state, setState] = useState<SessionState>({ status: "checking", user: null });

  const refresh = useCallback(() => {
    if (!backendConfigured()) {
      setState({ status: "unavailable", user: null });
      return;
    }
    backend()
      .auth.getSession()
      .then(({ data, error }) => {
        if (error) return setState({ status: "unavailable", user: null });
        const u = data?.session?.user;
        if (!u) return setState({ status: "out", user: null });
        setState({ status: "in", user: { id: String(u.id), email: String(u.email ?? ""), name: String(u.name ?? "") } });
      })
      .catch(() => setState({ status: "unavailable", user: null }));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the session from the backend client on mount
    refresh();
    listeners.add(refresh);
    return () => {
      listeners.delete(refresh);
    };
  }, [refresh]);

  return { ...state, refresh };
}

export async function signOut() {
  try {
    await backend().auth.signOut();
  } finally {
    notifySessionChanged();
  }
}

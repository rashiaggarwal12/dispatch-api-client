import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import type { SecretStore } from "../secrets";

export type AuthUser = { id: string; email: string };

/** Sign-in state and tokens. Supabase in the app; a fake in tests. */
export type AuthService = {
  /** Resolves once a saved session (if any) has been loaded. */
  ready: () => Promise<void>;
  user: () => AuthUser | null;
  /** A current access token, refreshed when needed. Null when signed out. */
  accessToken: () => Promise<string | null>;
  signIn: (email: string, password: string) => Promise<void>;
  /** Create an account. If the project wants email confirmation, the user isn't signed in yet. */
  signUp: (email: string, password: string) => Promise<{ needsConfirmation: boolean }>;
  /** Email a one-time code. */
  sendCode: (email: string) => Promise<void>;
  verifyCode: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  onChange: (cb: (user: AuthUser | null) => void) => () => void;
};

/** Tells the sync engine when a workspace has new changes on the server. */
export type RealtimeService = {
  /** Listen for new sync events in these workspaces, replacing any earlier subscription. */
  watch: (workspaceIds: string[], onEvent: (workspaceId: string) => void) => void;
  close: () => void;
};

/** Supabase stores its session under one key; we keep it encrypted with the other secrets. */
function secretStorage(secrets: SecretStore) {
  const key = (k: string) => `auth:${k}`;
  return {
    getItem: (k: string) => secrets.get(key(k)) ?? null,
    setItem: (k: string, v: string) => secrets.set(key(k), v),
    removeItem: (k: string) => secrets.delete(key(k)),
  };
}

function readable(err: { message: string } | null): Error | null {
  if (!err) return null;
  const m = err.message;
  if (/invalid login credentials/i.test(m)) return new Error("The email or password is wrong.");
  if (/email not confirmed/i.test(m)) {
    return new Error("Confirm your email first: open the link Supabase sent you, then sign in.");
  }
  if (/token has expired or is invalid/i.test(m))
    return new Error("That code is wrong or has expired.");
  if (/fetch failed|network/i.test(m))
    return new Error("Can't reach the sign-in server. Check your connection.");
  return new Error(m);
}

function toUser(u: { id: string; email?: string | undefined } | null | undefined): AuthUser | null {
  return u ? { id: u.id, email: u.email ?? "" } : null;
}

export function createSupabaseServices(opts: {
  url: string;
  anonKey: string;
  secrets: SecretStore;
}): { auth: AuthService; realtime: RealtimeService; client: SupabaseClient } {
  const client = createClient(opts.url, opts.anonKey, {
    auth: {
      storage: secretStorage(opts.secrets),
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  let current: AuthUser | null = null;
  const listeners = new Set<(user: AuthUser | null) => void>();
  const ready = client.auth.getSession().then(({ data }) => {
    current = toUser(data.session?.user);
  });
  client.auth.onAuthStateChange((_event, session) => {
    const next = toUser(session?.user);
    if (next?.id === current?.id && next?.email === current?.email) return;
    current = next;
    for (const cb of listeners) cb(next);
  });

  const auth: AuthService = {
    ready: () => ready,
    user: () => current,
    accessToken: async () => {
      const { data } = await client.auth.getSession();
      return data.session?.access_token ?? null;
    },
    signIn: async (email, password) => {
      const { error } = await client.auth.signInWithPassword({ email, password });
      const e = readable(error);
      if (e) throw e;
    },
    signUp: async (email, password) => {
      const { data, error } = await client.auth.signUp({ email, password });
      const e = readable(error);
      if (e) throw e;
      return { needsConfirmation: !data.session };
    },
    sendCode: async (email) => {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      });
      const e = readable(error);
      if (e) throw e;
    },
    verifyCode: async (email, code) => {
      const { error } = await client.auth.verifyOtp({ email, token: code, type: "email" });
      const e = readable(error);
      if (e) throw e;
    },
    signOut: async () => {
      const { error } = await client.auth.signOut({ scope: "local" });
      const e = readable(error);
      if (e) throw e;
    },
    onChange: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };

  let channel: RealtimeChannel | null = null;
  const realtime: RealtimeService = {
    watch: (workspaceIds, onEvent) => {
      if (channel) void client.removeChannel(channel);
      channel = null;
      if (workspaceIds.length === 0) return;
      channel = client
        .channel(`sync-events-${Date.now()}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "sync_events",
            filter: `workspace_id=in.(${workspaceIds.join(",")})`,
          },
          (payload) => {
            const ws = (payload.new as { workspace_id?: unknown }).workspace_id;
            if (typeof ws === "string") onEvent(ws);
          },
        )
        .subscribe();
    },
    close: () => {
      if (channel) void client.removeChannel(channel);
      channel = null;
    },
  };

  return { auth, realtime, client };
}

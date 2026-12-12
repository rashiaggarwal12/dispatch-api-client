-- Dispatch: workspaces, sync storage and the activity feed.
-- All writes go through the API (service connection). Clients only read, through RLS.

CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  owner_id UUID NOT NULL REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
  workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX idx_members_user ON workspace_members(user_id);

CREATE TABLE invites (
  token TEXT PRIMARY KEY,                         -- 32 random bytes, base64url
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('editor','viewer')),
  created_by UUID NOT NULL REFERENCES profiles(id),
  expires_at TIMESTAMPTZ NOT NULL, accepted_at TIMESTAMPTZ
);

CREATE SEQUENCE sync_seq;

CREATE TABLE items (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  parent_id UUID, kind TEXT NOT NULL CHECK (kind IN ('collection','folder','request')),
  name TEXT NOT NULL, sort_order DOUBLE PRECISION NOT NULL, data JSONB NOT NULL,
  version INT NOT NULL, seq BIGINT NOT NULL, deleted BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES profiles(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_items_ws_seq ON items(workspace_id, seq);
CREATE INDEX idx_items_parent ON items(parent_id);

CREATE TABLE environments (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, data JSONB NOT NULL,        -- secret variables stored with value = "" only
  version INT NOT NULL, seq BIGINT NOT NULL, deleted BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES profiles(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_env_ws_seq ON environments(workspace_id, seq);

CREATE TABLE sync_events (                         -- realtime signal + activity feed
  id BIGSERIAL PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL, actor_id UUID REFERENCES profiles(id),
  summary TEXT NOT NULL,                           -- "Riya updated GET /users"
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_events_ws ON sync_events(workspace_id, id DESC);
CREATE INDEX idx_events_created ON sync_events(created_at);

-- Membership check for RLS policies. SECURITY DEFINER so the policy on workspace_members
-- doesn't recurse into itself.
CREATE FUNCTION public.is_workspace_member(ws UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members WHERE workspace_id = ws AND user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.is_workspace_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_workspace_member(UUID) TO authenticated;

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE environments ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_events ENABLE ROW LEVEL SECURITY;

-- Read-only policies. There are no INSERT/UPDATE/DELETE policies, so clients can't write.
CREATE POLICY profiles_select ON profiles FOR SELECT TO authenticated USING (
  id = auth.uid() OR EXISTS (
    SELECT 1 FROM workspace_members m
    WHERE m.user_id = profiles.id AND public.is_workspace_member(m.workspace_id)
  )
);
CREATE POLICY workspaces_select ON workspaces FOR SELECT TO authenticated
  USING (public.is_workspace_member(id));
CREATE POLICY members_select ON workspace_members FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id));
-- Invites hold bearer tokens; nobody reads them directly.
CREATE POLICY items_select ON items FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY environments_select ON environments FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id));
CREATE POLICY sync_events_select ON sync_events FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  profiles, workspaces, workspace_members, invites, items, environments, sync_events
  FROM anon, authenticated;
REVOKE ALL ON invites FROM anon, authenticated;
REVOKE ALL ON SEQUENCE sync_seq FROM anon, authenticated;

-- Realtime: clients subscribe to sync_events of their workspaces.
ALTER PUBLICATION supabase_realtime ADD TABLE sync_events;

-- A profile for every auth user; the display name is the part of the email before "@".
CREATE FUNCTION public.handle_new_user() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, COALESCE(NULLIF(split_part(NEW.email, '@', 1), ''), 'user'))
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Users who signed up before this migration.
INSERT INTO profiles (id, display_name)
SELECT id, COALESCE(NULLIF(split_part(email, '@', 1), ''), 'user') FROM auth.users
ON CONFLICT (id) DO NOTHING;

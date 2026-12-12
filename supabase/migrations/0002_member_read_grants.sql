-- Signed-in users need table-level SELECT for RLS (and Realtime's authorization) to apply;
-- the policies from 0001 decide which rows they see. Writes stay revoked: they go through the API.
GRANT SELECT ON profiles, workspaces, workspace_members, items, environments, sync_events
  TO authenticated;

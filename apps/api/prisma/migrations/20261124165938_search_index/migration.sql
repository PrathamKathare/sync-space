-- Full-text search over document title + derived plain text.
CREATE INDEX "Document_search_idx" ON "Document"
  USING GIN (to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("searchText", '')));
-- Trigram-free prefix/ILIKE fallback relies on this btree for title ordering within a workspace.
CREATE INDEX "Document_workspace_updated_idx" ON "Document" ("workspaceId", "updatedAt" DESC);

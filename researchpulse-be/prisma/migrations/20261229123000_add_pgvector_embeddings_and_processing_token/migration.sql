-- Enable pgvector extension for semantic embedding storage and HNSW similarity search
CREATE EXTENSION IF NOT EXISTS vector;

-- Add embedding vector and metadata columns to canonical labels table
ALTER TABLE "labels"
  ADD COLUMN IF NOT EXISTS "embedding" vector(768),
  ADD COLUMN IF NOT EXISTS "embedding_model" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "embedding_dimensions" INTEGER;

-- Add HNSW approximate nearest-neighbour index using cosine distance
CREATE INDEX IF NOT EXISTS "labels_embedding_hnsw_idx"
  ON "labels"
  USING hnsw ("embedding" vector_cosine_ops);

-- Add processing ownership token to source_contents for concurrency-safe failure resets
ALTER TABLE "source_contents"
  ADD COLUMN IF NOT EXISTS "processing_token" VARCHAR(64);

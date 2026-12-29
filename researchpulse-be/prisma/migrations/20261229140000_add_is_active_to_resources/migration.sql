-- Add is_active flag to resources so sources can be enabled/disabled without deleting historical newsletters
ALTER TABLE "resources"
  ADD COLUMN IF NOT EXISTS "is_active" BOOLEAN NOT NULL DEFAULT true;

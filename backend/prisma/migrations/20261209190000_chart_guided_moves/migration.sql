ALTER TABLE "moves"
  ADD COLUMN "is_primary" BOOLEAN,
  ADD COLUMN "done_when" VARCHAR(280),
  ADD COLUMN "estimated_minutes" INTEGER,
  ADD COLUMN "assist_mode" VARCHAR(24),
  ADD COLUMN "assist_starter_prompt" VARCHAR(500),
  ADD COLUMN "saved_note" VARCHAR(500);

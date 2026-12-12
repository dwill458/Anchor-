ALTER TABLE "users"
  ADD COLUMN "acquisition_source" VARCHAR(64),
  ADD COLUMN "acquisition_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "email_sync_state" (
    "id" SERIAL NOT NULL,
    "source_email" VARCHAR(255) NOT NULL,
    "last_fetched_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_sync_state_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_sync_state_source_email_key" ON "email_sync_state"("source_email");

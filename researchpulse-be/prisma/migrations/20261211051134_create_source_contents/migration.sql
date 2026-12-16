-- CreateTable
CREATE TABLE "source_contents" (
    "id" SERIAL NOT NULL,
    "content_id" VARCHAR(50) NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_contents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "source_contents_content_id_key" ON "source_contents"("content_id");

/*
  Warnings:

  - You are about to drop the column `source_email` on the `email_sync_state` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[resource_id]` on the table `email_sync_state` will be added. If there are existing duplicate values, this will fail.
  - Added the optional column `resource_id` to `email_sync_state`.
  - Added the optional column `resource_id` to `source_contents`.
*/

-- AlterTable
ALTER TABLE "email_sync_state"
ADD COLUMN "resource_id" INTEGER;


-- AlterTable
ALTER TABLE "source_contents" ADD COLUMN     "resource_id" INTEGER;

-- CreateTable
CREATE TABLE "resources" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "source_email" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "labels" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "labels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resource_labels" (
    "id" SERIAL NOT NULL,
    "message_id" VARCHAR(255) NOT NULL,
    "resource_id" INTEGER NOT NULL,
    "label_id" INTEGER NOT NULL,
    "occurrence_count" INTEGER NOT NULL,

    CONSTRAINT "resource_labels_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "resources_source_email_key" ON "resources"("source_email");

-- CreateIndex
CREATE UNIQUE INDEX "labels_name_key" ON "labels"("name");

-- CreateIndex
CREATE UNIQUE INDEX "resource_labels_message_id_resource_id_label_id_key" ON "resource_labels"("message_id", "resource_id", "label_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_sync_state_resource_id_key" ON "email_sync_state"("resource_id");

-- AddForeignKey
ALTER TABLE "source_contents" ADD CONSTRAINT "source_contents_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_sync_state" ADD CONSTRAINT "email_sync_state_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resource_labels" ADD CONSTRAINT "resource_labels_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "source_contents"("message_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resource_labels" ADD CONSTRAINT "resource_labels_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resource_labels" ADD CONSTRAINT "resource_labels_label_id_fkey" FOREIGN KEY ("label_id") REFERENCES "labels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

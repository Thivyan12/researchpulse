/*
  Warnings:

  - You are about to drop the column `content_id` on the `source_contents` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[message_id]` on the table `source_contents` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `message_id` to the `source_contents` table without a default value. This is not possible if the table is not empty.

*/
-- DropIndex
DROP INDEX "source_contents_content_id_key";

-- AlterTable
ALTER TABLE "source_contents" DROP COLUMN "content_id",
ADD COLUMN     "message_id" VARCHAR(255) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "source_contents_message_id_key" ON "source_contents"("message_id");

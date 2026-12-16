/*
  Warnings:

  - You are about to drop the column `source_email` on the `email_sync_state` table. All the data in the column will be lost.
  - Made the column `resource_id` on table `email_sync_state` required. This step will fail if there are existing NULL values in that column.
  - Made the column `resource_id` on table `source_contents` required. This step will fail if there are existing NULL values in that column.

*/
-- DropForeignKey
ALTER TABLE "email_sync_state" DROP CONSTRAINT "email_sync_state_resource_id_fkey";

-- DropForeignKey
ALTER TABLE "source_contents" DROP CONSTRAINT "source_contents_resource_id_fkey";

-- DropIndex
DROP INDEX "email_sync_state_source_email_key";

-- AlterTable
ALTER TABLE "email_sync_state" DROP COLUMN "source_email",
ALTER COLUMN "resource_id" SET NOT NULL;

-- AlterTable
ALTER TABLE "source_contents" ALTER COLUMN "resource_id" SET NOT NULL;

-- AddForeignKey
ALTER TABLE "source_contents" ADD CONSTRAINT "source_contents_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_sync_state" ADD CONSTRAINT "email_sync_state_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

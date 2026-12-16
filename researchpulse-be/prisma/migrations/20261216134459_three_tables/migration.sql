-- DropForeignKey
ALTER TABLE "email_sync_state" DROP CONSTRAINT "email_sync_state_resource_id_fkey";

-- DropForeignKey
ALTER TABLE "source_contents" DROP CONSTRAINT "source_contents_resource_id_fkey";

-- AddForeignKey
ALTER TABLE "source_contents" ADD CONSTRAINT "source_contents_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_sync_state" ADD CONSTRAINT "email_sync_state_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

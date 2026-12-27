-- CreateEnum
CREATE TYPE "ProcessingStatus" AS ENUM ('pending', 'processing', 'completed', 'failed');

-- AlterTable
ALTER TABLE "source_contents" ADD COLUMN     "status" "ProcessingStatus" NOT NULL DEFAULT 'pending';

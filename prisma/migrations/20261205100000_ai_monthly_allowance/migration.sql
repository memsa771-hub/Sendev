-- AlterTable
ALTER TABLE "ShopSettings" DROP COLUMN "aiFreeQuestions",
ADD COLUMN     "aiMonthlyTokens" INTEGER;

-- AlterTable
ALTER TABLE "AiWallet" DROP COLUMN "resetsAt",
DROP COLUMN "used";

-- AlterTable
ALTER TABLE "AiLog" ADD COLUMN     "inputTokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "model" TEXT,
ADD COLUMN     "outputTokens" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "AiLog_fundedBy_createdAt_idx" ON "AiLog"("fundedBy", "createdAt");


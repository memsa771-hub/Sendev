-- CreateTable
CREATE TABLE "ShopSettings" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "confirmEnabled" BOOLEAN NOT NULL DEFAULT true,
    "codVerify" BOOLEAN NOT NULL DEFAULT true,
    "cancelOnNo" BOOLEAN NOT NULL DEFAULT true,
    "cancelAfterHours" INTEGER NOT NULL DEFAULT 24,
    "retries" INTEGER NOT NULL DEFAULT 1,
    "retryWaitHours" INTEGER NOT NULL DEFAULT 6,
    "scheme" TEXT NOT NULL DEFAULT 'teal',
    "setupDone" TEXT NOT NULL DEFAULT '[]',
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Message" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "orderId" TEXT,
    "orderName" TEXT,
    "type" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "dependsOnId" TEXT,
    "toPhone" TEXT NOT NULL,
    "customerName" TEXT,
    "templateName" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "params" TEXT NOT NULL,
    "buttonPayloads" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "wamid" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "reply" TEXT,
    "remindersSent" INTEGER NOT NULL DEFAULT 0,
    "repliedAt" DATETIME,
    "availableAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" DATETIME
);
INSERT INTO "new_Message" ("attempts", "availableAt", "buttonPayloads", "createdAt", "customerName", "dependsOnId", "id", "language", "lastError", "orderId", "orderName", "params", "priority", "repliedAt", "reply", "sentAt", "shop", "status", "templateName", "toPhone", "type", "wamid") SELECT "attempts", "availableAt", "buttonPayloads", "createdAt", "customerName", "dependsOnId", "id", "language", "lastError", "orderId", "orderName", "params", "priority", "repliedAt", "reply", "sentAt", "shop", "status", "templateName", "toPhone", "type", "wamid" FROM "Message";
DROP TABLE "Message";
ALTER TABLE "new_Message" RENAME TO "Message";
CREATE UNIQUE INDEX "Message_wamid_key" ON "Message"("wamid");
CREATE INDEX "Message_status_priority_availableAt_idx" ON "Message"("status", "priority", "availableAt");
CREATE INDEX "Message_shop_createdAt_idx" ON "Message"("shop", "createdAt");
CREATE UNIQUE INDEX "Message_shop_orderId_type_key" ON "Message"("shop", "orderId", "type");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

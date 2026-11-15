-- AlterTable
ALTER TABLE "Message" ADD COLUMN "campaignId" TEXT;

-- CreateTable
CREATE TABLE "Checkout" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "customerId" TEXT,
    "customerName" TEXT,
    "phone" TEXT,
    "total" REAL NOT NULL,
    "currency" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "abandonedAt" DATETIME NOT NULL,
    "stepsDone" INTEGER NOT NULL DEFAULT 0,
    "messagesSent" INTEGER NOT NULL DEFAULT 0,
    "lastCode" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "completedAt" DATETIME
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "segmentName" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "hasName" BOOLEAN NOT NULL DEFAULT false,
    "sendAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Chat" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "orderId" TEXT,
    "awaiting" TEXT,
    "menuSentAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ShopSettings" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "confirmEnabled" BOOLEAN NOT NULL DEFAULT true,
    "codVerify" BOOLEAN NOT NULL DEFAULT true,
    "cancelOnNo" BOOLEAN NOT NULL DEFAULT true,
    "cancelAfterHours" INTEGER NOT NULL DEFAULT 24,
    "retries" INTEGER NOT NULL DEFAULT 1,
    "retryWaitHours" INTEGER NOT NULL DEFAULT 6,
    "scheme" TEXT NOT NULL DEFAULT 'teal',
    "setupDone" TEXT NOT NULL DEFAULT '[]',
    "cartStep1" BOOLEAN NOT NULL DEFAULT true,
    "cartStep2" BOOLEAN NOT NULL DEFAULT true,
    "cartStep3" BOOLEAN NOT NULL DEFAULT false,
    "cartDiscount2" INTEGER NOT NULL DEFAULT 10,
    "cartDiscount3" INTEGER NOT NULL DEFAULT 15,
    "ssTracking" BOOLEAN NOT NULL DEFAULT true,
    "ssReturns" BOOLEAN NOT NULL DEFAULT true,
    "ssAddress" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("cancelAfterHours", "cancelOnNo", "codVerify", "confirmEnabled", "retries", "retryWaitHours", "scheme", "setupDone", "shop", "updatedAt") SELECT "cancelAfterHours", "cancelOnNo", "codVerify", "confirmEnabled", "retries", "retryWaitHours", "scheme", "setupDone", "shop", "updatedAt" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Checkout_shop_abandonedAt_idx" ON "Checkout"("shop", "abandonedAt");

-- CreateIndex
CREATE INDEX "Campaign_status_sendAt_idx" ON "Campaign"("status", "sendAt");

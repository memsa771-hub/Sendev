-- CreateTable
CREATE TABLE "WabaConnection" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "wabaId" TEXT NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "displayName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Message" (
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
    "repliedAt" DATETIME,
    "availableAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" DATETIME
);

-- CreateIndex
CREATE UNIQUE INDEX "WabaConnection_phoneNumberId_key" ON "WabaConnection"("phoneNumberId");

-- CreateIndex
CREATE UNIQUE INDEX "Message_wamid_key" ON "Message"("wamid");

-- CreateIndex
CREATE INDEX "Message_status_priority_availableAt_idx" ON "Message"("status", "priority", "availableAt");

-- CreateIndex
CREATE INDEX "Message_shop_createdAt_idx" ON "Message"("shop", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Message_shop_orderId_type_key" ON "Message"("shop", "orderId", "type");

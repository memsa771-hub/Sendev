-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AutomationRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "field" TEXT,
    "op" TEXT,
    "value" TEXT,
    "action" TEXT NOT NULL,
    "template" TEXT,
    "tag" TEXT,
    "delayHours" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_AutomationRule" ("action", "active", "createdAt", "field", "id", "lastError", "name", "op", "shop", "tag", "template", "trigger", "value") SELECT "action", "active", "createdAt", "field", "id", "lastError", "name", "op", "shop", "tag", "template", "trigger", "value" FROM "AutomationRule";
DROP TABLE "AutomationRule";
ALTER TABLE "new_AutomationRule" RENAME TO "AutomationRule";
CREATE INDEX "AutomationRule_shop_idx" ON "AutomationRule"("shop");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;


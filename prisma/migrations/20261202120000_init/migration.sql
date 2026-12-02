-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WabaConnection" (
    "shop" TEXT NOT NULL,
    "wabaId" TEXT NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "displayName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WabaConnection_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "ShopSettings" (
    "shop" TEXT NOT NULL,
    "confirmEnabled" BOOLEAN NOT NULL DEFAULT true,
    "codVerify" BOOLEAN NOT NULL DEFAULT true,
    "cancelOnNo" BOOLEAN NOT NULL DEFAULT true,
    "cancelAfterHours" INTEGER NOT NULL DEFAULT 24,
    "retries" INTEGER NOT NULL DEFAULT 1,
    "retryWaitHours" INTEGER NOT NULL DEFAULT 6,
    "scheme" TEXT NOT NULL DEFAULT 'teal',
    "sharedOff" BOOLEAN NOT NULL DEFAULT false,
    "setupDone" TEXT NOT NULL DEFAULT '[]',
    "setupDismissed" BOOLEAN NOT NULL DEFAULT false,
    "cartStep1" BOOLEAN NOT NULL DEFAULT true,
    "cartStep2" BOOLEAN NOT NULL DEFAULT true,
    "cartStep3" BOOLEAN NOT NULL DEFAULT true,
    "cartDiscount2" INTEGER NOT NULL DEFAULT 10,
    "cartDiscount3" INTEGER NOT NULL DEFAULT 15,
    "cartDiscounts" BOOLEAN NOT NULL DEFAULT false,
    "cartStep1Hours" INTEGER,
    "cartStep2Hours" INTEGER,
    "ssReturns" BOOLEAN NOT NULL DEFAULT true,
    "ssAddress" BOOLEAN NOT NULL DEFAULT false,
    "codOtpHighRisk" BOOLEAN NOT NULL DEFAULT false,
    "payLinkOffer" BOOLEAN NOT NULL DEFAULT false,
    "reviewEnabled" BOOLEAN NOT NULL DEFAULT true,
    "reviewDelayDays" INTEGER NOT NULL DEFAULT 5,
    "reviewUrl" TEXT,
    "crossSell" BOOLEAN NOT NULL DEFAULT false,
    "ssReorder" BOOLEAN NOT NULL DEFAULT true,
    "ownerPhone" TEXT,
    "planOverride" TEXT,
    "opsTags" TEXT NOT NULL DEFAULT '[]',
    "opsNotes" TEXT,
    "msgLimitOverride" INTEGER,
    "bonusMessages" INTEGER NOT NULL DEFAULT 0,
    "bonusPeriodStart" TIMESTAMP(3),
    "seatsOverride" INTEGER,
    "featureGrants" TEXT NOT NULL DEFAULT '[]',
    "discountPct" INTEGER,
    "discountUntil" TIMESTAMP(3),
    "discountNote" TEXT,
    "aiFreeQuestions" INTEGER,
    "coupon" TEXT,
    "cartStep3Hours" INTEGER,
    "killConfirm" BOOLEAN NOT NULL DEFAULT false,
    "killCart" BOOLEAN NOT NULL DEFAULT false,
    "killCampaigns" BOOLEAN NOT NULL DEFAULT false,
    "killSelfService" BOOLEAN NOT NULL DEFAULT false,
    "killAi" BOOLEAN NOT NULL DEFAULT false,
    "messageStyle" TEXT NOT NULL DEFAULT 'friendly',
    "deliveryPriority" TEXT NOT NULL DEFAULT 'normal',
    "ruleVip" BOOLEAN NOT NULL DEFAULT false,
    "vipAmount" DOUBLE PRECISION NOT NULL DEFAULT 150,
    "flowIds" TEXT NOT NULL DEFAULT '{}',
    "excludeTestOrders" BOOLEAN NOT NULL DEFAULT true,
    "excludeCancelled" BOOLEAN NOT NULL DEFAULT true,
    "salesMeasure" TEXT NOT NULL DEFAULT 'total',
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopSettings_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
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
    "repliedAt" TIMESTAMP(3),
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "billable" BOOLEAN,
    "pricingCategory" TEXT,
    "pricingType" TEXT,
    "campaignId" TEXT,
    "riskCheck" BOOLEAN NOT NULL DEFAULT false,
    "city" TEXT,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Checkout" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "customerId" TEXT,
    "customerName" TEXT,
    "phone" TEXT,
    "total" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "abandonedAt" TIMESTAMP(3) NOT NULL,
    "stepsDone" INTEGER NOT NULL DEFAULT 0,
    "messagesSent" INTEGER NOT NULL DEFAULT 0,
    "lastCode" TEXT,
    "items" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "Checkout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "segmentName" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "libraryTemplateId" TEXT,
    "customValues" TEXT NOT NULL DEFAULT '[]',
    "sendAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "revenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignOrder" (
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignOrder_pkey" PRIMARY KEY ("shop","orderId")
);

-- CreateTable
CREATE TABLE "Chat" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "orderId" TEXT,
    "awaiting" TEXT,
    "data" TEXT,
    "assignedTo" TEXT,
    "menuSentAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Chat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "body" TEXT NOT NULL,
    "vars" TEXT NOT NULL DEFAULT '[]',
    "example" TEXT NOT NULL DEFAULT '[]',
    "buttons" TEXT NOT NULL DEFAULT '[]',
    "footer" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryTemplateStatus" (
    "templateId" TEXT NOT NULL,
    "wabaId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryTemplateStatus_pkey" PRIMARY KEY ("templateId","wabaId")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "author" TEXT,
    "wamid" TEXT,
    "status" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentLog" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "customerId" TEXT,
    "event" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'whatsapp',
    "copyShown" TEXT,
    "sourceUrl" TEXT,
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsentLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "shop" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformConfig" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "PlatformConfig_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "BillingPlan" (
    "shop" TEXT NOT NULL,
    "planName" TEXT,
    "subscriptionId" TEXT,
    "status" TEXT,
    "isDevStore" BOOLEAN NOT NULL DEFAULT false,
    "country" TEXT,
    "city" TEXT,
    "quality" TEXT,
    "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purchasedAt" TIMESTAMP(3),
    "periodEnds" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingPlan_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "AiWallet" (
    "shop" TEXT NOT NULL,
    "used" INTEGER NOT NULL DEFAULT 0,
    "resetsAt" TIMESTAMP(3) NOT NULL,
    "apiKeyEnc" TEXT,
    "provider" TEXT,

    CONSTRAINT "AiWallet_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "AiLog" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "tools" TEXT NOT NULL,
    "tokens" INTEGER NOT NULL DEFAULT 0,
    "fundedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiDigest" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiDigest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminUser" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "totpSecret" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SettingsAudit" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actor" TEXT,
    "key" TEXT NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SettingsAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataExport" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DataExport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopApiKey" (
    "shop" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "oldKeyHash" TEXT,
    "oldValidUntil" TIMESTAMP(3),
    "webhookUrl" TEXT,
    "signingSecret" TEXT,
    "rotatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopApiKey_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "AutomationRule" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "field" TEXT,
    "op" TEXT,
    "value" TEXT,
    "action" TEXT NOT NULL,
    "libraryTemplateId" TEXT,
    "customValues" TEXT NOT NULL DEFAULT '[]',
    "tag" TEXT,
    "delayHours" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobLog" (
    "id" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanPurchase" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "test" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InboxSeat" (
    "shop" TEXT NOT NULL,
    "staff" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboxSeat_pkey" PRIMARY KEY ("shop","staff")
);

-- CreateTable
CREATE TABLE "Coupon" (
    "code" TEXT NOT NULL,
    "percent" INTEGER NOT NULL,
    "plans" TEXT NOT NULL DEFAULT '[]',
    "maxUses" INTEGER,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "PlanQuote" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "basePrice" DOUBLE PRECISION NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "source" TEXT,
    "coupon" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanQuote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingEvent" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "plan" TEXT,
    "amount" DOUBLE PRECISION,
    "detail" TEXT,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingEvent_pkey" PRIMARY KEY ("id")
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

-- CreateIndex
CREATE INDEX "Checkout_shop_abandonedAt_idx" ON "Checkout"("shop", "abandonedAt");

-- CreateIndex
CREATE INDEX "Campaign_status_sendAt_idx" ON "Campaign"("status", "sendAt");

-- CreateIndex
CREATE INDEX "CampaignOrder_campaignId_idx" ON "CampaignOrder"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryTemplate_name_language_key" ON "LibraryTemplate"("name", "language");

-- CreateIndex
CREATE INDEX "LibraryTemplateStatus_wabaId_status_idx" ON "LibraryTemplateStatus"("wabaId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_wamid_key" ON "ChatMessage"("wamid");

-- CreateIndex
CREATE INDEX "ChatMessage_shop_phone_createdAt_idx" ON "ChatMessage"("shop", "phone", "createdAt");

-- CreateIndex
CREATE INDEX "ConsentLog_shop_phone_createdAt_idx" ON "ConsentLog"("shop", "phone", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AiLog_shop_createdAt_idx" ON "AiLog"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "AiDigest_shop_createdAt_idx" ON "AiDigest"("shop", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser"("email");

-- CreateIndex
CREATE INDEX "SettingsAudit_shop_createdAt_idx" ON "SettingsAudit"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "DataExport_shop_createdAt_idx" ON "DataExport"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRule_shop_idx" ON "AutomationRule"("shop");

-- CreateIndex
CREATE INDEX "JobLog_job_createdAt_idx" ON "JobLog"("job", "createdAt");

-- CreateIndex
CREATE INDEX "PlanPurchase_createdAt_idx" ON "PlanPurchase"("createdAt");

-- CreateIndex
CREATE INDEX "PlanQuote_shop_plan_createdAt_idx" ON "PlanQuote"("shop", "plan", "createdAt");

-- CreateIndex
CREATE INDEX "BillingEvent_shop_createdAt_idx" ON "BillingEvent"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "BillingEvent_createdAt_idx" ON "BillingEvent"("createdAt");

-- AddForeignKey
ALTER TABLE "LibraryTemplateStatus" ADD CONSTRAINT "LibraryTemplateStatus_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "LibraryTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;


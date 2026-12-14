-- The verification-code (OTP) feature for high-risk COD orders is removed.
-- Codes that are still waiting will not be sent.
UPDATE "Message" SET "status" = 'cancelled', "lastError" = 'Verification codes are no longer offered'
WHERE "templateName" = 'cod_otp' AND "status" IN ('queued', 'processing');

-- AlterTable
ALTER TABLE "ShopSettings" DROP COLUMN "codOtpHighRisk";

-- AlterTable
ALTER TABLE "Message" DROP COLUMN "riskCheck";

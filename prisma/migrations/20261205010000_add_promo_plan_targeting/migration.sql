-- CreateTable
CREATE TABLE "PromoCodePlan" (
    "promoCodeId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,

    CONSTRAINT "PromoCodePlan_pkey" PRIMARY KEY ("promoCodeId","planId")
);

-- CreateIndex
CREATE INDEX "PromoCodePlan_planId_idx" ON "PromoCodePlan"("planId");

-- AddForeignKey
ALTER TABLE "PromoCodePlan" ADD CONSTRAINT "PromoCodePlan_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromoCodePlan" ADD CONSTRAINT "PromoCodePlan_promoCodeId_fkey" FOREIGN KEY ("promoCodeId") REFERENCES "PromoCode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "PromoCodePlan" ("promoCodeId", "planId")
SELECT promo."id", plan."id"
FROM "PromoCode" AS promo
CROSS JOIN "Plan" AS plan
WHERE plan."isActive" = true
  AND plan."pricePaise" > 0;

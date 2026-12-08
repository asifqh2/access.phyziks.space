ALTER TABLE "Entitlement" ALTER COLUMN "orderId" DROP NOT NULL;

ALTER TABLE "Entitlement" DROP CONSTRAINT "Entitlement_orderId_fkey";
ALTER TABLE "Entitlement"
  ADD CONSTRAINT "Entitlement_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

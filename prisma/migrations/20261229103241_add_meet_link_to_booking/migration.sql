-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "calEventId" TEXT,
ADD COLUMN     "meetLink" TEXT,
ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;

-- AlterTable
ALTER TABLE "BookingSlot" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;

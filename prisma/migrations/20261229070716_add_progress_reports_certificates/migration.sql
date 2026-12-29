-- AlterTable
ALTER TABLE "Booking" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text,
ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMP(3);

-- AlterTable
ALTER TABLE "BookingSlot" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text,
ALTER COLUMN "createdAt" SET DATA TYPE TIMESTAMP(3);

-- CreateTable
CREATE TABLE "WeeklyProgressReport" (
    "id" TEXT NOT NULL,
    "clerkUserId" TEXT NOT NULL,
    "weekLabel" TEXT NOT NULL,
    "topicsCount" INTEGER NOT NULL DEFAULT 0,
    "testsCount" INTEGER NOT NULL DEFAULT 0,
    "avgScore" DOUBLE PRECISION,
    "attendance" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "entries" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyProgressReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Certificate" (
    "id" TEXT NOT NULL,
    "clerkUserId" TEXT NOT NULL,
    "studentName" TEXT NOT NULL,
    "courseTitle" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Certificate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WeeklyProgressReport_clerkUserId_idx" ON "WeeklyProgressReport"("clerkUserId");

-- CreateIndex
CREATE INDEX "WeeklyProgressReport_expiresAt_idx" ON "WeeklyProgressReport"("expiresAt");

-- CreateIndex
CREATE INDEX "Certificate_clerkUserId_idx" ON "Certificate"("clerkUserId");

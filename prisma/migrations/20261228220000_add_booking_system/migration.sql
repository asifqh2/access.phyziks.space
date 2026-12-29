CREATE TABLE "BookingSlot" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "isBooked" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingSlot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BookingSlot_valid_range" CHECK ("endAt" > "startAt"),
    CONSTRAINT "BookingSlot_no_overlap"
      EXCLUDE USING gist (tstzrange("startAt", "endAt", '[)') WITH &&)
);

CREATE TABLE "Booking" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "slotId" TEXT NOT NULL,
    "studentUserId" TEXT NOT NULL,
    "question" VARCHAR(1200) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Booking_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Booking_question_length" CHECK (char_length(btrim("question")) BETWEEN 3 AND 1200)
);

CREATE UNIQUE INDEX "Booking_slotId_key" ON "Booking"("slotId");
CREATE INDEX "Booking_studentUserId_createdAt_idx" ON "Booking"("studentUserId", "createdAt");
CREATE INDEX "BookingSlot_startAt_idx" ON "BookingSlot"("startAt");

ALTER TABLE "Booking"
  ADD CONSTRAINT "Booking_slotId_fkey"
  FOREIGN KEY ("slotId") REFERENCES "BookingSlot"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

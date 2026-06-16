CREATE TYPE "DriverStatus" AS ENUM (
  'OFFLINE', 'ONLINE', 'ASSIGNED', 'PICKING_UP', 'DELIVERING'
);

CREATE TYPE "AssignmentState" AS ENUM (
  'OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'PICKED_UP', 'DELIVERED'
);

CREATE TABLE "Driver" (
  "id"          SERIAL              PRIMARY KEY,
  "userId"      INTEGER             NOT NULL UNIQUE,
  "status"      "DriverStatus"      NOT NULL DEFAULT 'OFFLINE',
  "lat"         DOUBLE PRECISION,
  "lng"         DOUBLE PRECISION,
  "ratingSum"   INTEGER             NOT NULL DEFAULT 0,
  "ratingCount" INTEGER             NOT NULL DEFAULT 0,
  "rating"      DOUBLE PRECISION    NOT NULL DEFAULT 0,
  "createdAt"   TIMESTAMP(3)        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3)        NOT NULL
);

CREATE INDEX "Driver_status_idx" ON "Driver"("status");

CREATE TABLE "Assignment" (
  "id"            SERIAL             PRIMARY KEY,
  "orderId"       INTEGER            NOT NULL,
  "driverId"      INTEGER            NOT NULL,
  "restaurantId"  INTEGER            NOT NULL,
  "restaurantLat" DOUBLE PRECISION,
  "restaurantLng" DOUBLE PRECISION,
  "customerLat"   DOUBLE PRECISION,
  "customerLng"   DOUBLE PRECISION,
  "state"         "AssignmentState"  NOT NULL DEFAULT 'OFFERED',
  "offeredAt"     TIMESTAMP(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "respondedAt"   TIMESTAMP(3),
  "pickedUpAt"    TIMESTAMP(3),
  "deliveredAt"   TIMESTAMP(3),
  CONSTRAINT "Assignment_driverId_fkey"
    FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "Assignment_orderId_driverId_key" ON "Assignment"("orderId", "driverId");
CREATE INDEX "Assignment_orderId_idx" ON "Assignment"("orderId");
CREATE INDEX "Assignment_driverId_state_idx" ON "Assignment"("driverId", "state");

CREATE TABLE "ProcessedEvent" (
  "eventId"     TEXT         PRIMARY KEY,
  "type"        TEXT         NOT NULL,
  "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "OutboxEvent" (
  "id"        SERIAL       PRIMARY KEY,
  "eventId"   TEXT         NOT NULL UNIQUE,
  "type"      TEXT         NOT NULL,
  "payload"   JSONB        NOT NULL,
  "requestId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentAt"    TIMESTAMP(3),
  "attempts"  INTEGER      NOT NULL DEFAULT 0,
  "lastError" TEXT
);

CREATE INDEX "OutboxEvent_sentAt_createdAt_idx" ON "OutboxEvent"("sentAt", "createdAt");

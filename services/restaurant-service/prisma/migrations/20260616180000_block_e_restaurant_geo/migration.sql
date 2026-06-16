-- Restaurant gains lat/lng so delivery-service can compute nearest-driver
-- via Haversine without a second HTTP hop. Nullable; restaurants without
-- geo just sit at the bottom of the assignment ranking.
ALTER TABLE "Restaurant" ADD COLUMN "lat" DOUBLE PRECISION;
ALTER TABLE "Restaurant" ADD COLUMN "lng" DOUBLE PRECISION;

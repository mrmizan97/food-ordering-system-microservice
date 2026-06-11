-- Phase 7: real authentication. Nullable because pre-existing users have no password yet.
ALTER TABLE "User" ADD COLUMN "passwordHash" TEXT;

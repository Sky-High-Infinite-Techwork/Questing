-- A dispute's status and what is saved with it must agree.
-- A finished dispute may have no decision, because a fix or a talk can settle it first.
ALTER TABLE "Dispute"
  ADD CONSTRAINT "Dispute_decision_fits_status" CHECK (
    CASE
      WHEN "status" IN ('decided', 'appealed') THEN "decidedAt" IS NOT NULL
      WHEN "status" = 'finished' THEN TRUE
      ELSE "decidedAt" IS NULL
    END),
  ADD CONSTRAINT "Dispute_appeal_is_whole" CHECK (
    num_nulls("appealedAt", "appealedById", "appealReason") IN (0, 3)
    AND ("appealedAt" IS NOT NULL OR num_nonnulls("appealFileId", "appealAdminId") = 0)),
  ADD CONSTRAINT "Dispute_appeal_fits_status" CHECK (
    CASE
      WHEN "status" = 'appealed' THEN "appealedAt" IS NOT NULL
      WHEN "status" = 'finished' THEN "appealedAt" IS NULL OR "decidedAt" IS NOT NULL
      ELSE "appealedAt" IS NULL
    END);

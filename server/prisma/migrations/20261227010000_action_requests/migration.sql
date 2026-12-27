-- CreateTable
CREATE TABLE "ActionRequest" (
    "accountId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "action" TEXT,
    "inputHash" TEXT,
    "answer" JSONB,
    "happenedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "input" JSONB,
    "leaseId" UUID,
    "leaseUntil" TIMESTAMPTZ(3),
    "unclearAnswers" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ActionRequest_pkey" PRIMARY KEY ("accountId","requestId")
);

-- CreateIndex
CREATE INDEX "ActionRequest_createdAt_idx" ON "ActionRequest"("createdAt");

-- CreateIndex
CREATE INDEX "ActionRequest_leaseUntil_idx" ON "ActionRequest"("leaseUntil");

-- AddForeignKey
ALTER TABLE "ActionRequest" ADD CONSTRAINT "ActionRequest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules that the types above cannot hold.
ALTER TABLE "ActionRequest"
  -- An answered request keeps no input and no lease.
  ADD CONSTRAINT "ActionRequest_answered_is_tidy" CHECK (
    "answer" IS NULL OR ("input" IS NULL AND "leaseId" IS NULL AND "leaseUntil" IS NULL)),
  ADD CONSTRAINT "ActionRequest_lease_is_whole" CHECK (("leaseId" IS NULL) = ("leaseUntil" IS NULL)),
  -- Only a request taken back before it ran has no action, and it is answered.
  ADD CONSTRAINT "ActionRequest_names_its_action" CHECK (
    ("action" IS NULL) = ("inputHash" IS NULL) AND ("action" IS NOT NULL OR "answer" IS NOT NULL));

-- CreateEnum
CREATE TYPE "InvestigationStatus" AS ENUM ('OPEN', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SubjectRole" AS ENUM ('PRIMARY', 'RELATED');

-- CreateEnum
CREATE TYPE "TransferKind" AS ENUM ('NATIVE', 'ERC20', 'ERC721', 'ERC1155');

-- CreateEnum
CREATE TYPE "FindingPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "EvidenceVerification" AS ENUM ('VERIFIED_VIA_RPC', 'UNVERIFIED', 'MISMATCH');

-- CreateEnum
CREATE TYPE "NotarizationStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Investigation" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "network" TEXT NOT NULL,
    "status" "InvestigationStatus" NOT NULL DEFAULT 'OPEN',
    "seedTxHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastAnalyzedAt" TIMESTAMP(3),

    CONSTRAINT "Investigation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvestigationSubject" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "label" TEXT,
    "role" "SubjectRole" NOT NULL DEFAULT 'PRIMARY',
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvestigationSubject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transaction" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "kind" "TransferKind" NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "network" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "from" TEXT NOT NULL,
    "to" TEXT,
    "value" TEXT NOT NULL,
    "tokenAddress" TEXT,
    "tokenSymbol" TEXT,
    "tokenName" TEXT,
    "tokenDecimals" INTEGER,
    "tokenId" TEXT,
    "success" BOOLEAN NOT NULL,
    "feeWei" TEXT,
    "method" TEXT,
    "sourceProvider" TEXT NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "collectedFor" TEXT NOT NULL,
    "raw" JSONB NOT NULL,

    CONSTRAINT "Transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Counterparty" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "label" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "txCount" INTEGER NOT NULL,
    "sentCount" INTEGER NOT NULL,
    "receivedCount" INTEGER NOT NULL,
    "nativeInWei" TEXT NOT NULL,
    "nativeOutWei" TEXT NOT NULL,

    CONSTRAINT "Counterparty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalysisRun" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "ruleSetVersion" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "txCount" INTEGER NOT NULL,
    "newTxCount" INTEGER NOT NULL,
    "truncated" BOOLEAN NOT NULL,
    "overviews" JSONB NOT NULL,
    "diff" JSONB NOT NULL,

    CONSTRAINT "AnalysisRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Finding" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" "FindingPriority" NOT NULL,
    "subject" TEXT NOT NULL,
    "txKeys" TEXT[],
    "txHashes" TEXT[],
    "trigger" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Finding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvidenceRecord" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "blockHash" TEXT NOT NULL,
    "blockTimestamp" TIMESTAMP(3) NOT NULL,
    "sourceProvider" TEXT NOT NULL,
    "rawReference" TEXT NOT NULL,
    "rawPayload" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "verification" "EvidenceVerification" NOT NULL,
    "integrityChecks" JSONB NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "collectedById" TEXT NOT NULL,
    "supersedesId" TEXT,

    CONSTRAINT "EvidenceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvestigatorNote" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "txHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvestigatorNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvidenceManifest" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "canonicalJson" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "evidenceCount" INTEGER NOT NULL,
    "findingCount" INTEGER NOT NULL,
    "noteCount" INTEGER NOT NULL,
    "previousId" TEXT,
    "changeSummary" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "EvidenceManifest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportVersion" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "manifestId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "contentJson" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "ReportVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotarizationRecord" (
    "id" TEXT NOT NULL,
    "manifestId" TEXT NOT NULL,
    "manifestSha256" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "contractAddress" TEXT,
    "txHash" TEXT,
    "blockNumber" BIGINT,
    "status" "NotarizationStatus" NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMP(3),
    "details" JSONB NOT NULL,

    CONSTRAINT "NotarizationRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Investigation_ownerId_updatedAt_idx" ON "Investigation"("ownerId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "InvestigationSubject_investigationId_address_key" ON "InvestigationSubject"("investigationId", "address");

-- CreateIndex
CREATE INDEX "Transaction_investigationId_timestamp_idx" ON "Transaction"("investigationId", "timestamp");

-- CreateIndex
CREATE INDEX "Transaction_investigationId_hash_idx" ON "Transaction"("investigationId", "hash");

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_investigationId_key_key" ON "Transaction"("investigationId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "Counterparty_investigationId_address_key" ON "Counterparty"("investigationId", "address");

-- CreateIndex
CREATE UNIQUE INDEX "AnalysisRun_investigationId_version_key" ON "AnalysisRun"("investigationId", "version");

-- CreateIndex
CREATE INDEX "Finding_runId_idx" ON "Finding"("runId");

-- CreateIndex
CREATE INDEX "EvidenceRecord_investigationId_txHash_idx" ON "EvidenceRecord"("investigationId", "txHash");

-- CreateIndex
CREATE UNIQUE INDEX "EvidenceRecord_investigationId_seq_key" ON "EvidenceRecord"("investigationId", "seq");

-- CreateIndex
CREATE INDEX "InvestigatorNote_investigationId_createdAt_idx" ON "InvestigatorNote"("investigationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EvidenceManifest_investigationId_version_key" ON "EvidenceManifest"("investigationId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "EvidenceManifest_investigationId_sha256_key" ON "EvidenceManifest"("investigationId", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "ReportVersion_investigationId_version_key" ON "ReportVersion"("investigationId", "version");

-- CreateIndex
CREATE INDEX "NotarizationRecord_manifestId_idx" ON "NotarizationRecord"("manifestId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigationSubject" ADD CONSTRAINT "InvestigationSubject_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Counterparty" ADD CONSTRAINT "Counterparty_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisRun" ADD CONSTRAINT "AnalysisRun_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AnalysisRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceRecord" ADD CONSTRAINT "EvidenceRecord_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigatorNote" ADD CONSTRAINT "InvestigatorNote_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigatorNote" ADD CONSTRAINT "InvestigatorNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceManifest" ADD CONSTRAINT "EvidenceManifest_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportVersion" ADD CONSTRAINT "ReportVersion_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportVersion" ADD CONSTRAINT "ReportVersion_manifestId_fkey" FOREIGN KEY ("manifestId") REFERENCES "EvidenceManifest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotarizationRecord" ADD CONSTRAINT "NotarizationRecord_manifestId_fkey" FOREIGN KEY ("manifestId") REFERENCES "EvidenceManifest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

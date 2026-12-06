-- Internal transactions: ETH moved by contract execution, stored next to top-level transfers.
ALTER TYPE "TransferKind" ADD VALUE IF NOT EXISTS 'INTERNAL';
ALTER TABLE "AnalysisRun" ADD COLUMN "collection" JSONB NOT NULL DEFAULT '{}';

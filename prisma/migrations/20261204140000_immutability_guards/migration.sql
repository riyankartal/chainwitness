-- Evidence integrity: raw evidence, manifests, reports, findings and collected transactions are append-only.
CREATE OR REPLACE FUNCTION chainwitness_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ChainWitness: % rows are append-only (% blocked)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER evidence_record_append_only BEFORE UPDATE OR DELETE ON "EvidenceRecord"
  FOR EACH ROW EXECUTE FUNCTION chainwitness_block_mutation();
CREATE TRIGGER evidence_manifest_append_only BEFORE UPDATE OR DELETE ON "EvidenceManifest"
  FOR EACH ROW EXECUTE FUNCTION chainwitness_block_mutation();
CREATE TRIGGER report_version_append_only BEFORE UPDATE OR DELETE ON "ReportVersion"
  FOR EACH ROW EXECUTE FUNCTION chainwitness_block_mutation();
CREATE TRIGGER finding_append_only BEFORE UPDATE OR DELETE ON "Finding"
  FOR EACH ROW EXECUTE FUNCTION chainwitness_block_mutation();
CREATE TRIGGER transaction_append_only BEFORE UPDATE OR DELETE ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION chainwitness_block_mutation();

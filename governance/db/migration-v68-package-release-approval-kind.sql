-- PackageRelease SEC kind：只放宽 approvals 的 type / subject CHECK，加入新值。
-- 新增值：approval_type package-release-approve，subject_type PACKAGE_RELEASE。
-- 不 UPDATE 历史审批。历史 action / release / break-glass 与原有市场 kind 的语义不变。
-- 历史 CHECK 值 release 不提升为注册 kind。
-- 回滚：停止再创建该 kind。不要把已消费行改回 APPROVED，也不要删掉仍被引用的新值。
-- 共享 runner 按分号切分并去掉注释，因此不用 DO 块。可重放。

ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_approval_type_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_approval_type_chk CHECK (approval_type IN ('market-listing-review','market-agent-grant','market-automation-subscribe','market-grant-bulk-revoke','market-install','package-release-approve','action','release','break-glass')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_approval_type_chk;

ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_subject_type_chk;
ALTER TABLE approvals ADD CONSTRAINT approvals_subject_type_chk CHECK (subject_type IS NULL OR subject_type IN ('USAGE_GRANT','AUTOMATION_SUBSCRIPTION','LISTING','BULK_REVOCATION','TOOL_ACTION','PACKAGE_RELEASE')) NOT VALID;
ALTER TABLE approvals VALIDATE CONSTRAINT approvals_subject_type_chk;

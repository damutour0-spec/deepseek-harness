-- ACX-A-REL-03：可消费发布指针。行只在暂存回读核对 Digest 与大小之后插入。
-- 对象读写不在本表的事务里，也不在 GAPA-R3-01 的生命周期事务里。
-- release.CONSUMABLE 是这条指针的证据状态，不改 package_release 的审批、灰度、激活用词。
-- 生产消费方尚未接线，由 ACX-A-REL-02 及后续发布路径接入。本表不表示运行时已经可消费。
CREATE TABLE IF NOT EXISTS artifact_release_pointer (
  id                 TEXT PRIMARY KEY,
  idempotency_key    TEXT NOT NULL,
  version_ids        JSONB NOT NULL,
  version_set_digest TEXT NOT NULL,
  content_digest     TEXT NOT NULL,
  size_bytes         BIGINT NOT NULL,
  object_uri         TEXT NOT NULL,
  payload_digest     TEXT NOT NULL,
  release_state      TEXT NOT NULL DEFAULT 'release.CONSUMABLE',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT artifact_release_pointer_consumable_chk
    CHECK (release_state = 'release.CONSUMABLE' AND length(object_uri) > 0 AND size_bytes >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_artifact_release_pointer_idempotency
  ON artifact_release_pointer (idempotency_key);

CREATE INDEX IF NOT EXISTS idx_artifact_release_pointer_object_uri
  ON artifact_release_pointer (object_uri);

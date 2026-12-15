-- GAPC-P0-02：新 RolePackage 版本把 Ontology 闭包放进 dependency_manifest。
-- 编号是 v78，紧跟 v77。本文件不读、不改 v72 / v75 / v76 / v77。
-- expand-only。只加可空列，不设会回填旧行的 DEFAULT。
-- 不改已有行，不重算包摘要。
-- 旧行保持 NULL。NULL 不是已对账，新 Listing 不得把它当成对账通过。
-- 已有包仍按原来的摘要可读。
ALTER TABLE role_package ADD COLUMN IF NOT EXISTS dependency_manifest JSONB;

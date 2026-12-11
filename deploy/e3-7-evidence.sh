#!/bin/bash
# E3-7 验收证据汇总（修正版：QA 指出的 4 处失效已修）
#   1) final assistant text 用 assistant/message 的 text 块精确比对（不再用整串 LIKE）
#   2) trace 查询修正 artifact id，并显式列出链路
#   3) digest_match 直接比较 observed_digest = artifact.content_digest
#   4) I01 区分「有 tenant 列的对象」与「经 FK 链间接证明」的对象
set -u
PW="${EAAGP_SUDO_PW:?}"
SID="${1:-ses.1795407766290.9f6b419d}"
TID="${2:-run.1795408190978}"
ART="${3:-ba.1795401727427}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }

echo '=== A01-A03 资产（有 tenant 列）==='
q "SELECT 'asset='||ad.id||' version='||av.id||' eval='||COALESCE(av.eval_status,'-')||' tenant='||ad.tenant_id FROM asset_definition ad JOIN asset_version av ON av.asset_id=ad.id WHERE av.id='skill.e37.01@1.0.0'"
q "SELECT 'asset_eval='||id||' status='||status||' tenant='||tenant_id FROM asset_evaluation_runs WHERE asset_version_id='skill.e37.01@1.0.0' ORDER BY created_at DESC LIMIT 1"

echo '=== R02 产物（无 tenant 列，经 role_definition 间接）==='
q "SELECT 'artifact='||ba.id||' digest='||ba.content_digest||' patch_rows='||jsonb_array_length(ba.dependency_manifest->'patch')||' provider='||(ba.dependency_manifest::text ILIKE '%artifact-skill-provider%')::text||' role_tenant='||rd.tenant_id FROM build_artifact ba JOIN role_package rp ON rp.id=ba.role_package_id JOIN role_definition rd ON rd.id=rp.role_id WHERE ba.id='$ART'"

echo '=== R03 评估闭包（有 tenant 列）==='
q "SELECT 'eval='||id||' status='||status||' tenant='||tenant_id||' closure='||COALESCE(closure->>'status','-')||' closure_digest='||left(COALESCE(closure_digest,'-'),20)||' assets='||COALESCE(jsonb_array_length(closure->'assets'),0)||' failures='||COALESCE((closure->'failures')::text,'-') FROM evaluation_runs WHERE artifact_id='$ART' AND status='passed' ORDER BY created_at DESC LIMIT 1"

echo '=== R04/R05/R06 发布与审批（无 tenant 列，经 FK 链间接）==='
q "SELECT 'release='||pr.id||' status='||pr.status||' approved_by='||COALESCE(pr.approved_by,'-')||' eval='||COALESCE(pr.evaluation_run_id,'-')||' sig_alg='||COALESCE(pr.signature_algorithm,'-')||' key='||COALESCE(pr.signature_key_id,'-') FROM package_release pr WHERE pr.id='rel.e3.7.001'"
q "SELECT 'manifest='||id||' status='||status||' digest='||left(content_digest,22)||' entries='||jsonb_array_length(entries)||' sig_key='||COALESCE(signing_key_id,'-') FROM release_manifest WHERE release_id='rel.e3.7.001' AND status='ACTIVE'"

echo '=== D01/D02 部署（observed_digest 与 artifact digest 直接比对）==='
q "SELECT 'asg='||ra.id||' state='||ra.state||' desired_release='||COALESCE(ra.desired_release_id,'(null)')||' observed_art='||COALESCE(ra.observed_artifact_id,'-')||' digest_match='||(ra.observed_digest = ba.content_digest)::text FROM runtime_assignments ra LEFT JOIN build_artifact ba ON ba.id=ra.observed_artifact_id WHERE ra.id='asg.e37.001'"

echo '=== S01-S03 会话/Lease/Ready 证据（真实列：status/steps/evidence）==='
q "SELECT 'session='||session_id||' status='||status||' created='||created_at::text FROM market_session WHERE session_id='$SID'"
q "SELECT 'lease='||lease_id||' status='||status||' expires='||expires_at::text||' renew_after='||COALESCE(renew_after::text,'-')||' updated='||COALESCE(updated_at::text,'-') FROM market_lease WHERE session_id='$SID'"
q "SELECT 'ready_evidence='||count(1)||' latest='||COALESCE(max(status),'-')||' steps_passed='||COALESCE(max((SELECT count(1) FROM jsonb_array_elements(steps) s WHERE (s->>'passed')::boolean))::text,'-') FROM market_ready_evidence WHERE session_id='$SID'"
echo '--- loaded[] 中的 SKILL 条目 ---'
q "SELECT 'type='||(e->>'type')||' ref='||(e->>'ref')||' status='||(e->>'status')||' size='||COALESCE(e->>'size','-')||' materialized='||COALESCE(e->>'materialized','-')||' digest='||left(COALESCE(e->>'digest','-'),22) FROM market_ready_evidence v, jsonb_array_elements(COALESCE(v.evidence->'loadReport'->'loaded', v.evidence->'loaded', '[]'::jsonb)) e WHERE v.session_id='$SID' AND e->>'type'='SKILL' ORDER BY v.received_at DESC LIMIT 1"

echo '=== T02 助手最终文本（assistant/message 的 text 块精确比对）==='
q "SELECT 'assistant_text_blocks='||COALESCE(string_agg(t.text, ' | '),'(none)')||' exact_match='||(bool_or(t.text = '{\"ok\":\"e3-7-pass\"}'))::text FROM task_run tr, jsonb_array_elements(tr.result->'events') e, LATERAL jsonb_array_elements_text(jsonb_path_query_array(e->'event'->'data', '\$.**.text')) AS t(text) WHERE tr.id='$TID' AND (e->'event'->>'type')='assistant/message'"
q "SELECT 'task='||id||' status='||status||' release='||COALESCE(package_release_id,'-')||' session_id='||COALESCE(session_id,'(null)')||' tool_calls='||(SELECT count(1) FROM task_run t2, jsonb_array_elements(t2.result->'events') e2 WHERE t2.id=t.id AND (e2->'event'->>'type')='tool/call')::text FROM task_run t WHERE id='$TID'"

echo '=== T01 证据：skill 工具调用 + provider 名 ==='
q "SELECT 'tool_call='||COALESCE(e->'event'->'data'->>'name','-')||' args='||left(COALESCE((e->'event'->'data'->'arguments')::text,'-'),160) FROM task_run tr, jsonb_array_elements(tr.result->'events') e WHERE tr.id='$TID' AND (e->'event'->>'type')='tool/call' ORDER BY (e->'event'->>'seq')::int LIMIT 3"
q "SELECT 'provider_mentioned='||(tr.result::text ILIKE '%mfg-artifact-skills%')::text FROM task_run tr WHERE tr.id='$TID'"

echo '=== T03 追溯（对象链；无只读接口，session_id 为空即无法反查）==='
q "SELECT 'chain='||rp.role_id||' -> '||ba.id||' -> '||rel.id||' -> '||rm.id||' -> '||rpa.asset_version_id FROM build_artifact ba JOIN role_package rp ON rp.id=ba.role_package_id JOIN package_release rel ON rel.artifact_id=ba.id JOIN release_manifest rm ON rm.release_id=rel.id AND rm.status='ACTIVE' LEFT JOIN role_package_assets rpa ON rpa.role_package_id=rp.id WHERE ba.id='$ART' LIMIT 1"

echo '=== I01 租户隔离（有 tenant 列的对象逐个核对）==='
q "SELECT 'tenant_objects: assets='||(SELECT count(1) FROM asset_definition WHERE tenant_id='tenant-a')||' asset_versions_via_def='||(SELECT count(1) FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE ad.tenant_id='tenant-a')||' asset_evals_outside='||(SELECT count(1) FROM asset_evaluation_runs WHERE asset_version_id='skill.e37.01@1.0.0' AND tenant_id<>'tenant-a')||' evals_outside='||(SELECT count(1) FROM evaluation_runs WHERE artifact_id='$ART' AND tenant_id<>'tenant-a')||' sessions_outside='||(SELECT count(1) FROM market_session WHERE session_id='$SID' AND tenant_id<>'tenant-a')||' grants_outside='||(SELECT count(1) FROM market_grant WHERE grant_id='grant.e3.7.001' AND tenant_id<>'tenant-a')"

echo '=== Lease 时间缺口核对（QA 发现项）==='
q "SELECT 'lease_expires='||l.expires_at::text||' task_created='||t.created_at::text||' task_after_lease='||(t.created_at > l.expires_at)::text FROM market_lease l JOIN task_run t ON t.id='$TID' WHERE l.session_id='$SID'"

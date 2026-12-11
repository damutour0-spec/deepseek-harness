SELECT 'grant.release_content_digest' AS k, release_content_digest AS v FROM market_grant WHERE grant_id='grant.e3.001'
UNION ALL
SELECT 'manifest.body.releaseContentDigest', manifest->>'releaseContentDigest' FROM release_manifest WHERE id='rm.e3.001'
UNION ALL
SELECT 'manifest.release_content_digest', release_content_digest FROM release_manifest WHERE id='rm.e3.001'
UNION ALL
SELECT 'manifest.content_digest', content_digest FROM release_manifest WHERE id='rm.e3.001';

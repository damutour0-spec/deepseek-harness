SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_name IN ('market_grant','release_manifest')
ORDER BY table_name, ordinal_position;

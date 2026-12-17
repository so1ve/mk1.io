-- Migrate legacy /posts/<slug> discussion page keys and note refs to /writing/<slug>.
UPDATE discussions
SET page_key = '/writing/' || substr(page_key, 8)
WHERE page_key LIKE '/posts/%';

UPDATE notes
SET ref_json = replace(ref_json, '"url":"/posts/', '"url":"/writing/')
WHERE ref_json LIKE '%"url":"/posts/%';

UPDATE page
SET meta_data = meta_data - 'system'
WHERE slug = 'about'
  AND meta_data->>'system' = 'about';

DROP TABLE IF EXISTS article_view_day;
DROP TABLE IF EXISTS visitor;

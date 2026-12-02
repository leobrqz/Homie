CREATE TABLE pantry_item_tags (
  item_id TEXT NOT NULL REFERENCES pantry_items(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES catalog_entries(id),
  PRIMARY KEY(item_id, tag_id)
);
CREATE INDEX pantry_item_tags_tag ON pantry_item_tags(tag_id);

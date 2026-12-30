-- This file contains no credentials or remotely supplied configuration.
CREATE TABLE IF NOT EXISTS community_model_limits (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  daily_limit INTEGER NOT NULL CHECK(typeof(daily_limit)='integer' AND daily_limit BETWEEN 0 AND 10000)
);
INSERT OR IGNORE INTO system_settings(key,value_json,created_at,updated_at) VALUES
  ('creation_model_limits','{}',unixepoch()*1000,unixepoch()*1000),
  ('membership_catalog','{"models":{},"gallery":{},"skills":{}}',unixepoch()*1000,unixepoch()*1000);
INSERT OR IGNORE INTO daily_safety_limits(metric,global_limit,user_limit,global_mode,user_mode) VALUES
  ('model_calls',0,0,'unlimited','unlimited'),
  ('output_tokens',0,0,'unlimited','unlimited'),
  ('redfox_calls',0,0,'unlimited','unlimited'),
  ('note_hd',0,0,'unlimited','unlimited'),
  ('points',0,0,'paused','paused');
INSERT OR IGNORE INTO point_cost_rules(action,amount) VALUES
  ('photo_wash',0),('note_hd',0),('rankings',0),('note',0),('comments',0),('analysis',0),('trends',0),('hotspots',0),('hotspot_works',0);

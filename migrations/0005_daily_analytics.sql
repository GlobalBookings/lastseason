CREATE TABLE IF NOT EXISTS analytics_events (
  id TEXT PRIMARY KEY,
  event_date TEXT NOT NULL,
  event_name TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  page_path TEXT NOT NULL,
  params_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS analytics_events_date_name
  ON analytics_events (event_date, event_name);

CREATE INDEX IF NOT EXISTS analytics_events_date_visitor
  ON analytics_events (event_date, visitor_id);

CREATE TABLE IF NOT EXISTS daily_report_deliveries (
  report_date TEXT PRIMARY KEY,
  recipient TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  provider_id TEXT,
  attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

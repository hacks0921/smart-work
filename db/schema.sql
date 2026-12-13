-- 검사운영 파트 업무관리 SQLite 스키마 (v3.0)

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  name TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT '파트원',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_admin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  name TEXT PRIMARY KEY REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member'
);

CREATE TABLE IF NOT EXISTS yearly_goals (
  id TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '기타',
  owner TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  target_metric TEXT NOT NULL DEFAULT '',
  headcount_saving REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT '진행',
  color TEXT NOT NULL DEFAULT '#3867e8',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  goal_id TEXT REFERENCES yearly_goals(id) ON DELETE SET NULL,
  owner TEXT NOT NULL REFERENCES members(name) ON UPDATE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '기타',
  priority TEXT NOT NULL DEFAULT '중',
  status TEXT NOT NULL DEFAULT '진행',
  start_date TEXT,
  due_date TEXT,
  completed_at TEXT,
  estimated_hours REAL NOT NULL DEFAULT 0,
  headcount_saving REAL NOT NULL DEFAULT 0,
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_logs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  owner TEXT NOT NULL REFERENCES members(name) ON UPDATE CASCADE,
  log_date TEXT NOT NULL,
  hours REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  status_snapshot TEXT NOT NULL DEFAULT '진행',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_links (
  id TEXT PRIMARY KEY,
  source_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  target_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  relation TEXT NOT NULL DEFAULT '협업',
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(source_task_id, target_task_id, relation)
);

CREATE TABLE IF NOT EXISTS profiles (
  name TEXT PRIMARY KEY REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT '파트원',
  ax_level TEXT NOT NULL DEFAULT '미취득',
  mas_level TEXT NOT NULL DEFAULT '미취득',
  six_sigma_level TEXT NOT NULL DEFAULT '미취득',
  certs_json TEXT NOT NULL DEFAULT '[]',
  notes_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS competency_self (
  person TEXT PRIMARY KEY REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  scores_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS competency_peer (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evaluator TEXT NOT NULL,
  target TEXT NOT NULL REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  scores_json TEXT NOT NULL DEFAULT '[]',
  eval_date TEXT NOT NULL,
  is_seed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  member_name TEXT NOT NULL REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_schedules (
  member_name TEXT NOT NULL REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  work_type TEXT NOT NULL,
  start_time TEXT NOT NULL DEFAULT '',
  end_time TEXT NOT NULL DEFAULT '',
  work_hours REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (member_name, work_date)
);

CREATE TABLE IF NOT EXISTS weekly_plans (
  id TEXT PRIMARY KEY,
  member_name TEXT NOT NULL REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  plan_date TEXT NOT NULL,
  title TEXT NOT NULL,
  goal_id TEXT REFERENCES yearly_goals(id) ON DELETE SET NULL,
  is_done INTEGER NOT NULL DEFAULT 0,
  result_note TEXT NOT NULL DEFAULT '',
  plan_html TEXT NOT NULL DEFAULT '',
  result_html TEXT NOT NULL DEFAULT '',
  assigned_by TEXT NOT NULL DEFAULT '',
  request_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_goal ON tasks(goal_id);
CREATE INDEX IF NOT EXISTS idx_tasks_owner ON tasks(owner);
CREATE INDEX IF NOT EXISTS idx_work_logs_owner_date ON work_logs(owner, log_date);
CREATE INDEX IF NOT EXISTS idx_work_logs_task ON work_logs(task_id);
CREATE INDEX IF NOT EXISTS idx_task_links_source ON task_links(source_task_id);
CREATE INDEX IF NOT EXISTS idx_task_links_target ON task_links(target_task_id);
CREATE INDEX IF NOT EXISTS idx_competency_peer_target ON competency_peer(target);
CREATE INDEX IF NOT EXISTS idx_sessions_member ON sessions(member_name);
CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_work_schedules_date ON work_schedules(work_date);
CREATE INDEX IF NOT EXISTS idx_weekly_plans_member_date ON weekly_plans(member_name, plan_date);
CREATE INDEX IF NOT EXISTS idx_weekly_plans_date ON weekly_plans(plan_date);

CREATE TABLE IF NOT EXISTS weekly_plan_comments (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES weekly_plans(id) ON DELETE CASCADE,
  author TEXT NOT NULL REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  recipient TEXT NOT NULL REFERENCES members(name) ON UPDATE CASCADE ON DELETE CASCADE,
  sender TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_member TEXT NOT NULL DEFAULT '',
  target_date TEXT NOT NULL DEFAULT '',
  target_plan_id TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wp_comments_plan ON weekly_plan_comments(plan_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient, is_read, created_at DESC);

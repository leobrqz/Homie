CREATE TABLE task_routines (
  id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT, category_id TEXT, priority TEXT NOT NULL CHECK(priority IN ('low','normal','high')),
  frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekly','monthly')), starts_on TEXT NOT NULL,
  interval INTEGER NOT NULL CHECK(interval BETWEEN 1 AND 365), day_of_week INTEGER CHECK(day_of_week BETWEEN 0 AND 6), due_day INTEGER CHECK(due_day BETWEEN 1 AND 31),
  assigned_member_id TEXT, alert_days INTEGER NOT NULL DEFAULT 0 CHECK(alert_days BETWEEN 0 AND 365), created_at TEXT NOT NULL, created_by_member_id TEXT NOT NULL,
  archived_at TEXT, FOREIGN KEY(category_id) REFERENCES catalog_entries(id),
  FOREIGN KEY(assigned_member_id,household_id) REFERENCES members(id,household_id), FOREIGN KEY(created_by_member_id,household_id) REFERENCES members(id,household_id)
);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  routine_id TEXT, period_key TEXT, title TEXT NOT NULL, description TEXT, category_id TEXT,
  priority TEXT NOT NULL CHECK(priority IN ('low','normal','high')), status TEXT NOT NULL CHECK(status IN ('todo','doing','done','cancelled')),
  due_on TEXT, assigned_member_id TEXT, alert_days INTEGER NOT NULL DEFAULT 0 CHECK(alert_days BETWEEN 0 AND 365),
  created_at TEXT NOT NULL, created_by_member_id TEXT NOT NULL, completed_on TEXT, completed_by_member_id TEXT,
  FOREIGN KEY(routine_id) REFERENCES task_routines(id) ON DELETE SET NULL,
  FOREIGN KEY(category_id) REFERENCES catalog_entries(id),
  FOREIGN KEY(assigned_member_id,household_id) REFERENCES members(id,household_id),
  FOREIGN KEY(created_by_member_id,household_id) REFERENCES members(id,household_id),
  FOREIGN KEY(completed_by_member_id,household_id) REFERENCES members(id,household_id),
  UNIQUE(routine_id,period_key)
);
CREATE INDEX tasks_household_due_idx ON tasks(household_id,status,due_on);
CREATE TABLE task_activities (
  id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE, task_id TEXT,
  title TEXT NOT NULL, description TEXT, category_id TEXT, performed_by_member_id TEXT NOT NULL, occurred_on TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by_member_id TEXT NOT NULL, invalidated_at TEXT, invalidated_by_member_id TEXT,
  FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE SET NULL,
  FOREIGN KEY(category_id) REFERENCES catalog_entries(id),
  FOREIGN KEY(performed_by_member_id,household_id) REFERENCES members(id,household_id),
  FOREIGN KEY(created_by_member_id,household_id) REFERENCES members(id,household_id),
  FOREIGN KEY(invalidated_by_member_id,household_id) REFERENCES members(id,household_id)
);
CREATE INDEX task_activities_household_idx ON task_activities(household_id,occurred_on,created_at);

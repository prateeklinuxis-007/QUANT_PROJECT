import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'slit.db');

function cleanupDbFiles(): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const target = `${DB_PATH}${suffix}`;
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {
      // Ignore cleanup errors for absent or busy sidecar files
    }
  }
}

function openHealthyDatabase(): Database.Database {
  const tryOpen = () => {
    const conn = new Database(DB_PATH);
    conn.pragma('busy_timeout = 5000');
    // DELETE journal mode avoids -wal/-shm shared-memory files that corrupt
    // or trigger SQLITE_PROTOCOL across container restarts and snapshots.
    conn.pragma('journal_mode = DELETE');
    conn.pragma('synchronous = FULL');
    return conn;
  };

  let conn: Database.Database | null = null;
  try {
    conn = tryOpen();
    const check = conn.pragma('quick_check', { simple: true });
    if (check !== 'ok') {
      throw new Error(`SQLite quick_check returned: ${String(check)}`);
    }
    return conn;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.info(`Rebuilding local SQLite market cache (${reason}).`);
    try {
      conn?.close();
    } catch {
      // Ignore close errors
    }
    cleanupDbFiles();
    return tryOpen();
  }
}

export const db = openHealthyDatabase();

process.once('exit', () => {
  try {
    if (db.open) db.close();
  } catch {
    // Ignore close errors during shutdown
  }
});

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS securities (
      symbol TEXT PRIMARY KEY,
      yahoo_symbol TEXT NOT NULL,
      company_name TEXT NOT NULL,
      sector TEXT NOT NULL,
      exchange TEXT NOT NULL DEFAULT 'NSE',
      currency TEXT NOT NULL DEFAULT 'INR',
      is_benchmark INTEGER NOT NULL DEFAULT 0,
      inclusion_reason TEXT NOT NULL
    );
  `);

  const secCols = db.prepare(`PRAGMA table_info(securities)`).all() as Array<{ name: string }>;
  const secColNames = new Set(secCols.map((c) => c.name));
  if (!secColNames.has('exchange')) {
    db.exec(`ALTER TABLE securities ADD COLUMN exchange TEXT NOT NULL DEFAULT 'NSE'`);
  }
  if (!secColNames.has('currency')) {
    db.exec(`ALTER TABLE securities ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR'`);
  }

  db.exec(`

    CREATE TABLE IF NOT EXISTS observations (
      symbol TEXT NOT NULL,
      date TEXT NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      adj_close REAL NOT NULL,
      volume REAL NOT NULL,
      turnover REAL NOT NULL,
      turnover_is_estimated INTEGER NOT NULL DEFAULT 1,
      num_trades INTEGER,
      delivery_qty REAL,
      delivery_pct REAL,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (symbol, date)
    );

    CREATE INDEX IF NOT EXISTS idx_obs_symbol_date ON observations(symbol, date);

    CREATE TABLE IF NOT EXISTS indicators (
      symbol TEXT NOT NULL,
      date TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (symbol, date)
    );

    CREATE TABLE IF NOT EXISTS garch_models (
      symbol TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS regimes (
      symbol TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      horizon TEXT NOT NULL,
      model_name TEXT NOT NULL,
      feature_set TEXT NOT NULL,
      symbol TEXT NOT NULL,
      date TEXT NOT NULL,
      prob REAL NOT NULL,
      actual_label INTEGER,
      threshold REAL NOT NULL,
      predicted_label INTEGER NOT NULL,
      base_rate REAL NOT NULL,
      split TEXT NOT NULL,
      contributions_json TEXT NOT NULL,
      model_version TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pred_lookup ON predictions(horizon, model_name, feature_set, symbol, date);

    CREATE TABLE IF NOT EXISTS evaluations (
      horizon TEXT NOT NULL,
      model_name TEXT NOT NULL,
      feature_set TEXT NOT NULL,
      split TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (horizon, model_name, feature_set, split)
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data_date TEXT NOT NULL,
      alert_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      metric_name TEXT NOT NULL,
      metric_value REAL NOT NULL,
      threshold REAL NOT NULL,
      explanation TEXT NOT NULL,
      target_module TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS watchlists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      symbols_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS data_runs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      status TEXT NOT NULL,
      symbols_updated INTEGER NOT NULL,
      records_inserted INTEGER NOT NULL,
      warnings_json TEXT NOT NULL,
      error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS workflow_logs (
      id TEXT PRIMARY KEY,
      workflow_name TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      status TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      summary TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

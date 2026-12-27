-- author IS NULL は同期分。手入力は入力者を必須とする。
CREATE TABLE IF NOT EXISTS entries(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 day TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('expense','income')),
 amount INTEGER NOT NULL CHECK(amount>=0),
 category TEXT NOT NULL, subcategory TEXT,
 memo TEXT NOT NULL, account TEXT NOT NULL, institution TEXT NOT NULL,
 author TEXT CHECK(author IS NULL OR length(author)>0)
);
CREATE UNIQUE INDEX IF NOT EXISTS mf_unique
 ON entries(day,amount,memo,account,institution) WHERE author IS NULL;
CREATE INDEX IF NOT EXISTS by_month ON entries(substr(day,1,7));
CREATE TABLE IF NOT EXISTS balances(
 day TEXT NOT NULL, category TEXT NOT NULL, account TEXT NOT NULL, amount INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS by_day ON balances(day);
CREATE TABLE IF NOT EXISTS holdings(
 account TEXT NOT NULL, institution TEXT NOT NULL, category TEXT NOT NULL,
 name TEXT NOT NULL, amount INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS summaries(
 month TEXT NOT NULL, kind TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS by_summary_month ON summaries(month);
CREATE TABLE IF NOT EXISTS budgets(
 month TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
 PRIMARY KEY(month,category)
);
CREATE TABLE IF NOT EXISTS manual_balances(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 person TEXT NOT NULL CHECK(person='妻'),
 label TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(amount>=0),
 updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

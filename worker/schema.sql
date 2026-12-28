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
-- 同日同額の複数取引を保持。同期は対象月をトランザクション内で置換する。
DROP INDEX IF EXISTS mf_unique;
-- 旧DBのkind制約と正の金額を保持し、全画面で同じ純額を使う。
CREATE VIEW IF NOT EXISTS ledger_v3 AS
SELECT id,day,amount,account,institution,memo,author,
  CASE WHEN subcategory='未分類' THEN '' ELSE subcategory END subcategory,
  CASE WHEN category='未分類' THEN '要確認'
       WHEN author IS NULL AND category='競馬' THEN '趣味・娯楽' ELSE category END category,
  CASE WHEN author IS NULL AND category='資金移動' THEN 'transfer'
       WHEN author IS NULL AND kind='income' AND instr(memo,'返品') THEN 'refund'
       WHEN author IS NULL AND category='競馬' THEN IIF(kind='expense','bet','payout')
       ELSE kind END kind
FROM entries;
CREATE VIEW IF NOT EXISTS spending_v3 AS
SELECT *, IIF(kind='income','income','expense') flow,
  IIF(kind IN ('refund','payout'),-amount,amount) net
FROM ledger_v3 WHERE kind!='transfer';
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

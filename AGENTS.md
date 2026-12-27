# ふたりの家計簿

- 本体は worker/（Cloudflare Workers + D1）。公開URL: https://kakei-app.oosima-hinako.workers.dev/
- GitHub main に push すると Cloudflare Workers Builds が自動デプロイする（Root directory /worker）。
- 認証は Cloudflare Access（夫婦のメールのみ）。アプリ内にPINは無い。/api/sync は SYNC_TOKEN で保護。
- 実データ・トークン・金額をコードやコミットに入れない。data/ と config.json は gitignore 済み。
- 変更したら worker/test.mjs を実行し、push する。Muse も同じ GitHub を見る。
- Muse からの指示は INBOX.md、結果は OUTBOX.md。

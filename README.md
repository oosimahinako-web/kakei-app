# ふたりの家計簿

家族で共有する家計簿です。外出先から使う場合は [Cloudflare 版](#cloudflare-版) を参照してください。

## ローカル版

ローカル版は Python 3.10以上の標準ライブラリと、モダンブラウザで動作します。外部CDNやパッケージのインストールは不要です。

## 起動

```sh
cd ~/workspace/projects/kakei-app
python3 import_mf.py
python3 app.py --port 8000
```

同じ端末で <http://127.0.0.1:8000/> を開きます。ポート省略時も8000です。終了は Ctrl+C です。取り込み済みでJSONに変更がなければ、次回からは起動コマンドだけで使えます。起動だけで新規の空のDBも作れます。

### PINの確認・変更

プロジェクト直下の `config.json` をローカルのエディタで開き、`pin` の値を確認してください。ファイルがない場合は起動時にランダムに生成します。変更するときは引用符を残して半角数字4桁に書き換え、サーバーを再起動します。先頭のゼロも残ります。

画面右上のロックで終了できます。画面再読み込みでもPIN入力に戻ります。サーバー側のセッションは最後の認証済みリクエストから30分で失効します。1分間に5回失敗すると家族全員のログインが一時的に制限されます。入力者は記録用の名前で、どちらの端末からも手入力分を編集・削除できます。

### スマホから使う場合

- 家庭内の信頼できる同一LANで、サーバー端末のLAN側IPを指定して起動します。例えば `python3 app.py --host 192.168.1.20 --port 8000` の場合、スマホから `http://192.168.1.20:8000/` を開きます。アドレスは実際の端末のものに置き換えます。サーバー端末を起動したままにし、ファイアウォールで接続元を家庭内の端末に限定します。隔離されたクラウド環境では同一LANの方法は使えません。
- 標準の通信は平文HTTPです。4桁PINは簡易ロックで、通信や保存データを暗号化しません。インターネットへの直接公開、ポート転送、公開URLを発行するトンネルは避けてください。
- 離れた場所からの利用には、管理できる端末同士のプライベートVPNや認証付きSSHトンネルなどが候補です。外部中継や課金を伴うサービスは設定していません。
- 別端末で変更した内容は、タブに戻るとき（入力画面を除く）か、再読み込みしてPINを入力すると反映されます。

## 使い方

- **ホーム**で最新の総資産と口座別残高、選択月の収入・支出・収支と前月との差を確認します。負債を含む口座残高を合算しています。前月の明細がない場合は差を表示しません。月切り替えは収支に適用され、資産は表示日付の最新残高です。
- **家計簿**で左右の矢印から対象月を選びます。棒は支出全体に占める割合です。カテゴリをタップすると、その支出明細が開きます。
- **明細**では内容、カテゴリ、小カテゴリを検索し、収入・支出で絞り込めます。カテゴリの絞り込みは「×」で解除できます。
- **手入力**では現金の収入・支出を正の整数で登録します。日付の初期値は日本時間の今日です。カテゴリと入力者は自由入力もできます。明細の「編集」から修正・削除できます。手入力は月の収支と予算消化率に反映し、取得済みの口座残高や保有資産は変更しません。
- **予算**では対象月のカテゴリをタップして設定・変更します。消化率は当月のカテゴリ支出を予算で割った割合です。ゼロを保存すると解除されます。
- **資産**には最新の保有資産の名称、金融機関・口座、種別、評価額が並びます。

## 取り込みと同期

`python3 import_mf.py` はローカルのJSONだけを読みます。各ファイルは `structuredContent` で包まれた形式と、その中身だけの形式に対応します。

| 保存先 | 用途 |
| --- | --- |
| `data/tx-YYYY-MM-01.json` | 月全体の取引。該当月の取得分を置き換え、日付・金額・内容・口座（金融機関を含む）が一致するものは1件にします |
| `data/balances.json` | 日付別の口座残高。取り込んだ日付ごとに更新します |
| `data/holdings.json` | 最新の保有資産に入れ替えます |
| `data/summaries.json` | 月別カテゴリ集計を参照用に保存します |
| `data/tools.json` | 取得コマンドのスキーマ。同期では上書きしません |
| `data/kakei.sqlite3` | 取り込み結果・手入力・予算の保存先です |

家計簿の集計元は重複を除いた取引と手入力です。集計済みJSONは二重加算しません。同日に同内容の取引が実際に複数回あった場合も1件になるため、取得元と差が出る場合があります。振替は取得対象外です。月別ファイルがない月の既存明細は残ります。月別でない `transactions.json` は読みません。手入力と予算は再取り込みでも残ります。

### 任意の手動同期

```sh
./sync.sh
```

この操作だけは認証済みの `/opt/hatch/bin/moneyforward-me` を通じてマネーフォワードMEに問い合わせます。外部通信を禁止しているときは実行せず、ローカル取り込みを使ってください。リクエストの引数は日付・月または空のオブジェクトで、ローカルの家計データやPINを渡しません。

日本時間の当月（今日まで）と前2か月の明細を月ごとに取得し、今日と過去2か月末の残高、最新保有資産、3か月の集計を取得します。全取得後に一時ディレクトリから取り込み、成功後にJSONを更新します。認証切れや1か月で500件を超えた場合など、取得失敗時は既存データを更新せず終了します。同期の同時実行は避けてください。自動実行の登録はありません。

## データ保護とテスト

`data/` 全体、SQLite関連ファイル、`config.json` はGitの対象外です。すでに追跡されているファイルには除外設定が効かないため、コミット前にも確認してください。実データ、設定、画面のスクリーンショットは共有しないでください。バックアップはサーバーと同期を停止し、DBを含む `data/` を暗号化された安全な場所へコピーします。手入力と予算はJSONから復元できません。

```sh
python3 -m unittest -v
```

テストは一時フォルダの架空データを使います。HTTPテストはループバックへのバインドが必要です。同期テストは取得コマンドを模擬し、外部接続しません。

## Cloudflare 版

スマホとPCで同じ D1 を使います。既存のローカル版とは別の保存先です。共有 PIN でログインします。ローカルの SQLite、手入力、予算、過去の JSON は自動転送しません。初回同期で取得するのは当月と前2か月です。

| ファイル | 役割 |
| --- | --- |
| `worker/public/` | 配信する画面、CSS、JS、イラスト、レスポンスヘッダー |
| `worker/index.mjs` | 通常 API と同期認証。外部パッケージ不要 |
| `worker/sync.mjs` | 取得結果の検証と D1 一括更新 |
| `worker/schema.sql` | 取引と手入力を格納する entries、残高、保有資産、カテゴリ集計、予算 |
| `worker/wrangler.toml` | kakei-app、DB、静的ファイル、公開 URL の設定 |
| `sync-worker.sh` | Muse で実行する送信処理。Python 3 標準ライブラリを使用 |

Workers Free、D1 を想定しています。課金プランへの切り替えは不要です。利用開始時に各サービスの無料枠を確認し、運用中はリクエスト数・CPU 時間・D1 の読み書きと容量を確認してください。履歴は自動削除しません。上限を超えると同期や閲覧に失敗することがあります。

### 送信なしの動作確認

プロジェクト直下で実行します。Node.js 24 の node:sqlite と node:test で SQL、API、画面の描画処理を確認します。Python のテストは取得コマンドと HTTPS 通信を模擬します。実データや Cloudflare の資格情報は不要です。

```sh
node worker/test.mjs
sh -n sync-worker.sh
python3 -m unittest worker.test_sync
```

### Workers Builds（GitHub 連携）

1. GitHub リポジトリを連携し、Worker 名を `kakei-app`、ルートディレクトリを `worker/` にします。ビルドコマンドは空欄にし、デプロイコマンドには `npx wrangler@4 deploy` を指定します。
2. D1 は Wrangler の[自動プロビジョニング](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning)を使います。初回の API 利用時に Worker が `schema.sql` のテーブルとインデックスを作成します。既存のものは保持します。同期前に `DB` のバインド先が目的の `kakei-db` か確認してください。
3. Worker の実行時のシークレットに、推測しにくい長い `APP_PIN` と独立したランダムな `SYNC_TOKEN` を設定します。ビルド用の環境変数やリポジトリには保存しません。`APP_PIN` が未設定ならログインを含む通常 API は 503、`SYNC_TOKEN` が未設定なら同期は 401 を返します。
4. HTTPS で開き、ログインとログアウトを確認します。通常 API は同一オリジンに限定し、ログイン後のセッションは最長12時間有効です。同じ IP から10分間に5回連続で PIN を誤ると、その時間枠が終わるまでログインを制限します。

Cloudflare Access は任意です。同期パスにも Access を適用する場合は、同期用のサービストークンを許可してください。

### Muse からの毎朝の同期

Muse の秘密情報ストアや権限を本人だけに限定した環境ファイルから、次の環境変数を実行プロセスに渡します。スクリプトは環境ファイルを自動では読みません。値はリポジトリ、コマンド履歴、ログに残さないでください。

| 変数 | 設定内容 |
| --- | --- |
| WORKER_URL | デプロイ結果の `https://kakei-app.<自分のサブドメイン>.workers.dev`。パスなし |
| SYNC_TOKEN | Worker の secret と同じ値 |
| CF_ACCESS_CLIENT_ID | Access 使用時のみ、Muse 専用サービスの Client ID |
| CF_ACCESS_CLIENT_SECRET | Access 使用時のみ、同サービスの Client Secret |

```sh
cd ~/workspace/projects/kakei-app
./sync-worker.sh
```

初回は送信先ホストを照合して手動実行し、スマホで同期結果を確認します。その後 Muse で同じコマンドを毎朝1回（例として日本時間の朝7時）実行するよう登録します。UTC のスケジューラなら前日の22時です。ジョブには上記の環境変数と認証済みの `/opt/hatch/bin/moneyforward-me` が必要です。自動登録処理は含みません。期限前にサービス用トークンを更新し、同時実行は避けてください。

- 日本時間で今月の今日までと前2か月の明細、今日と過去2か月末の残高、最新の保有資産、3か月のカテゴリ集計を取得します。取得に失敗したら送信しません。全件をメモリ内でまとめ、指定ホストだけに HTTPS POST します。リダイレクトは追いません。ローカル版のファイルは更新しません。
- `POST /api/sync` は JSON と `Authorization: Bearer <SYNC_TOKEN>` が必須です。Access 使用時は `CF-Access-Client-Id` と `CF-Access-Client-Secret` を併送します。本文は `months`（YYYY-MM の配列）、`transactions`、`balances`、`holdings`、`summaries`（取得元の household_summaries）の各配列です。各取得結果の structuredContent 形式にも対応します。
- 月ごとの完全な明細を送ってください。months を省略すると明細がある月だけ更新します。明示した月の空配列はその月の同期明細を消します。残高は日付単位、集計は月単位、保有資産は全体を置換します。D1 の batch でまとめて反映し、失敗時はロールバックします。重複判定はローカル版と同じで、実際に別々の同一内容の取引もまとめられることがあります。再送しても手入力と予算は残ります。
- 通常 API はいずれも同一オリジンから JSON を POST します。`/api/data` は指定月（省略時は日本時間の当月）の明細、前月と当月の集計、予算、最新資産を返します。`/api/entry` は手入力の追加と編集、`/api/delete` は手入力の削除、`/api/budget` は予算設定と解除に使用します。集計済みの取得データは二重加算しません。

### Aドライブへの控え

暗号化され、本人だけが読める Aドライブを使います。次は WSL で Aドライブが `/mnt/a` にマウント済みの場合の例です。実際のマウント位置を確認し、同期・手入力を一時停止して実行します。D1 のエクスポートには手入力・予算を含む個人情報が入ります。

```sh
cd ~/workspace/projects/kakei-app
(
  set -eu
  umask 077
  mountpoint -q /mnt/a
  dest="/mnt/a/kakei/$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$dest/worker"
  cp README.md sync-worker.sh "$dest/"
  cp -R worker/public "$dest/worker/"
  cp worker/*.mjs worker/test_sync.py worker/schema.sql worker/wrangler.toml "$dest/worker/"
  cd worker
  npx wrangler@4 d1 export kakei-db --remote --output="$dest/kakei.backup.sql"
  test -s "$dest/kakei.backup.sql"
)
```

控えに資格情報や .wrangler は含めません。復元テストは空の別 DB で行ってください。ローカル版のデータは上記の「データ保護とテスト」に従って別途保管します。

設定時の参照先は [Wrangler](https://developers.cloudflare.com/workers/wrangler/configuration/)、[workers.dev と Access](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)、[サービストークン](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)、[D1](https://developers.cloudflare.com/d1/get-started/)、[D1 の制限](https://developers.cloudflare.com/d1/platform/limits/) です。

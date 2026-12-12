# OJP Discord障害通知

GitHub Actions の `OJP uptime monitor` が OJP の公開 HTTPS URL `/api/health/db` をおおむね5分おきに確認します。VPSの外から確認するため、OJPのWeb・DB障害やVPSへの接続断が対象です。WebとDBが正常なままジャッジworkerだけ止まった場合は、この監視では検知しません。

HTTP 200 かつ `ok: true` を正常とします。2回連続で失敗したときに障害、障害通知を送った後の最初の成功で復旧を1回ずつ通知します。通知の状態はActionsキャッシュに保存し、Discordへの送信が失敗した回は状態を進めません。キャッシュ削除や監視停止中は通知が遅れたり、再送されたりすることがあります。

## 初回設定

1. Discordのサーバー設定から「連携サービス」→「ウェブフック」で通知先のテキストチャンネルを選び、Webhook URLをコピーします。[Discordの手順](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks)
2. GitHubの[このリポジトリのActions secrets](https://github.com/kazu107/ojp/settings/secrets/actions)から、新しいRepository secretを作成します。名前は `DISCORD_WEBHOOK_URL`、値は先ほどのURLそのものです。末尾に `/github` は付けません。[GitHubの設定手順](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)
3. [OJP uptime monitor](https://github.com/kazu107/ojp/actions/workflows/uptime-monitor.yml) の「Run workflow」を開き、ブランチ `main`、`mode: test` で実行します。Discordに「OJP 通知テスト」が届くことを確認してください。テスト通知は障害判定の状態を変えません。

URLの値をチャット、コミット、ログに書かないでください。Secretが未設定の間はヘルスチェックだけが動きます。漏えいした場合はDiscordで対象WebhookのURLを再発行するか、新しいWebhookに置き換え、Secretを更新してください。

## 確認

- 手動で `mode: check` を実行すると本番URLを確認できます。通常の5分監視に加えて、この手動実行も1回の判定として数えます。
- GitHub Actionsの定期実行は混雑時に遅延し、公開リポジトリでは60日間活動がない場合に無効になることがあります。[GitHubの定期実行仕様](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- 変更のテストは `node --test tests/discord-health.test.mjs` です。VPS設定やアプリの再デプロイは不要です。

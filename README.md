# 表情アバター（face-avatar）

スマホのカメラで顔の表情・頭の動きを取り込み、3Dアバターを動かすWebアプリ（PWA）。
life-agent のエージェント07のMVPを、GitHub Pages公開用に切り出した公開リポジトリ。

公開URL: https://7min-prog.github.io/face-avatar/

## できること
- カメラ開始 → MediaPipe Face Landmarker（端末内処理）が blendshape を取得
- 笑顔・まばたき（左右）・口の開き・眉上げ・頭の向きを Three.js の簡易3D顔に同期
- 口を大きく開けると「ドパッ」エフェクト＋音（表情トリガーの実例）
- デモモード：カメラなしでも自動アニメーションで確認できる
- Jev（TypeSafe）判定用に静止画を1枚撮るボタン（未連携のため送信はしない）

## プライバシー
カメラ映像は端末内だけで処理し、サーバーへ送りません。
外部から読み込むのはライブラリと顔モデルファイルのみです。

## Androidでアプリのように使う
公開URLを Chrome で開き、メニューから「ホーム画面に追加」すると
全画面のPWAとして使えます。

## 構成
静的ファイルのみ（ビルド不要）。GitHub Actions（`.github/workflows/pages.yml`）で
main への push のたびに GitHub Pages へ自動デプロイします。

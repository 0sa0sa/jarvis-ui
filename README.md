# jarvis-ui — VoiceCore

音声(読み上げ / マイク入力)に反応して発光・膨張するサイバーチックなUIプロトタイプ集。
依存ライブラリなしの静的ページ(Three.jsのみ `vendor/` に同梱)。

**Live demo:** https://0sa0sa.github.io/jarvis-ui/(おすすめ: [radial 3D](https://0sa0sa.github.io/jarvis-ui/radial.html))

## 起動

```sh
python3 -m http.server 8934
# → http://localhost:8934/
```

## プロトタイプ

| ページ | 内容 |
|---|---|
| `index.html` | **instrument** — 同心円の計器盤(WebGLシェーダー) |
| `wave.html` | **organic wave** — 有機的な波状シェル+ジオデシック球 |
| `blueprint.html` | **blueprint HUD** — Iron Man風の金属ダイヤル |
| `vision.html` | **spatial** — Vision Pro風ガラスオーブ(fbmプラズマ) |
| `radial.html` | **radial 3D** — Three.js実3D+ゴッドレイ放射ブラー、カメラ周回、CAMERA TUNER付き |
| `console.html` / `pulse.html` / `reactor.html` | 追加実験プロトタイプ |

## 操作

- テキストを入力して **読み上げ**(`SpeechSynthesis`、単語境界ごとにUIが脈動)
- **マイク入力** で実音声の音量に追従(`AnalyserNode` RMS)
- 各ページ上部のナビで相互移動

## 実装メモ

- 発話反応は平滑化した `level (0..1)` が駆動: リング半径・発光強度・回転速度・ゴッドレイの露光などに反映
- `glkit.js`: 共有WebGLブートストラップ(hash / fbm / arcDist などのGLSLヘルパー)
- `radial.js`: Kenny Mitchell式ゴッドレイ(ジッターサンプリング+ブライトパス閾値でゴーストバンディング対策)

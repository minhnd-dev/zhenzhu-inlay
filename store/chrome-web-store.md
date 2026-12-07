# Chrome Web Store submission

Everything to paste into the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole)
for Inlay, in dashboard order. The same zip and most of this text work for Microsoft Edge Add-ons.

## 0. Before uploading

1. Run the release checklist in `AGENTS.md` (packs check, typecheck, lint, tests, build, `npm audit --omit=dev`,
   evals, manual QA of the unpacked `dist/`).
2. Make sure these pages answer (they are published from `apps/inlay-site` in the Zhenzhu monorepo):
   - https://zhenzhu.app/inlay/privacy.html
   - https://zhenzhu.app/inlay/terms.html
   - https://zhenzhu.app/inlay/pricing.html
   - https://zhenzhu.app/inlay/activate.html (Polar's page after checkout)
3. Build the zip: `npm run package` → `release/inlay-<version>.zip` (refuses a dev build).
4. Tag the commit you upload, e.g. `git tag v0.1.0`, so the last good build is always known.

## 1. Package

Upload `release/inlay-<version>.zip`. Name and summary come from the manifest via `_locales/`
(en, vi, zh_CN, ja, ko, es), so the listing's language menu offers those six languages.

## 2. Store listing

- **Category:** Education
- **Language:** English (default); add Vietnamese, Chinese (China), Japanese, Korean, Spanish.
- **Homepage URL:** https://zhenzhu.app/inlay
- **Support URL:** mailto:support@zhenzhu.app (or the pricing page's questions)
- **Mature content:** No

### Description

Keep claims to what ships: Japanese and Chinese are the supported languages to learn. The zh, ja,
ko and es texts below are drafts; have a native speaker read them before publishing.

#### en

```
Learn a language from the pages you already read.

Inlay swaps a few English words on the pages you browse for the language you're learning, at your level, with the meaning that fits the sentence. Japanese and Chinese today.

HOW IT WORKS
• Pick your level (from Beginner to JLPT N1 or HSK 6) and Inlay sets in the words just above what you know.
• Choose how much: single words, phrases, whole sentences or a paragraph, from a light sprinkle to a lot.
• Hover or tap a word for its card: reading, meaning in this sentence, and keyboard shortcuts to mark it known or save it.
• Review with FSRS spaced repetition right on the page, or save words and sentences to Anki with AnkiConnect.

PRIVATE BY DESIGN
• Known words, reviews and saved sentences stay in your browser. Export a backup any time.
• Words with one meaning come from dictionaries built into Inlay and are never sent anywhere.
• Gmail, Google Docs, GitHub and common bank and payment sites are off by default. Code and text fields are never touched, and one click puts the page back.

FREE, PRO, OR YOUR OWN KEY
• Free: word and phrase meanings through Inlay Cloud with a daily allowance. No account needed.
• Inlay Pro ($4.99/month or $39/year): whole sentences and paragraphs picked to fit your vocabulary, with no API key to set up. Try 10 sentences free.
• Your own key: connect DeepSeek, Gemini, OpenAI, OpenRouter, Claude or a local model and every mode is open, billed by your provider.

Privacy policy: https://zhenzhu.app/inlay/privacy.html
Made by Zhenzhu, the popup dictionary for Mac.
```

#### vi

```
Học ngoại ngữ ngay trên những trang bạn vẫn đọc.

Inlay thay vài từ tiếng Anh trên trang bạn đang xem bằng ngôn ngữ bạn đang học, đúng trình độ của bạn và đúng nghĩa trong câu. Hiện hỗ trợ tiếng Nhật và tiếng Trung.

CÁCH HOẠT ĐỘNG
• Chọn trình độ (từ Mới bắt đầu đến JLPT N1 hoặc HSK 6), Inlay chèn những từ vừa cao hơn vốn từ của bạn.
• Chọn mức độ: từng từ, cụm từ, cả câu hoặc đoạn văn, ít hay nhiều tùy bạn.
• Rê chuột hoặc chạm vào từ để xem thẻ: cách đọc, nghĩa trong câu này, và phím tắt để đánh dấu đã biết hoặc lưu lại.
• Ôn tập bằng FSRS ngay trên trang, hoặc lưu từ và câu sang Anki qua AnkiConnect.

RIÊNG TƯ NGAY TỪ THIẾT KẾ
• Từ đã biết, lịch ôn và câu đã lưu nằm trong trình duyệt của bạn. Xuất bản sao lưu bất cứ lúc nào.
• Từ chỉ có một nghĩa được tra bằng từ điển có sẵn trong Inlay, không gửi đi đâu.
• Gmail, Google Docs, GitHub và các trang ngân hàng, thanh toán phổ biến được tắt sẵn. Ô nhập liệu và đoạn code không bao giờ bị đụng tới, một cú bấm là trang trở lại như cũ.

MIỄN PHÍ, PRO HOẶC KEY RIÊNG
• Miễn phí: nghĩa của từ và cụm từ qua Inlay Cloud, có hạn mức mỗi ngày. Không cần tài khoản.
• Inlay Pro ($4.99/tháng hoặc $39/năm): cả câu và đoạn văn được chọn theo vốn từ của bạn, không cần cài API key. Dùng thử miễn phí 10 câu.
• Key riêng: kết nối DeepSeek, Gemini, OpenAI, OpenRouter, Claude hoặc mô hình chạy trên máy, mọi chế độ đều mở, chi phí tính theo nhà cung cấp của bạn.

Chính sách quyền riêng tư: https://zhenzhu.app/inlay/privacy.html
Một sản phẩm của Zhenzhu, từ điển popup cho Mac.
```

#### zh_CN

```
在你常读的网页里学外语。

Inlay 会把你浏览的英文网页中的少量词语换成你正在学的语言，难度贴合你的水平，释义贴合句子语境。目前支持日语和中文。

使用方式
• 选择你的水平（从零基础到 JLPT N1 或 HSK 6），Inlay 会放入比你现有词汇略高一级的词。
• 选择替换范围：单词、短语、整句或整段，数量多少由你决定。
• 悬停或点按词语即可查看卡片：读音、在本句中的意思，以及标记为已掌握或收藏的快捷键。
• 直接在网页上用 FSRS 间隔重复复习，或通过 AnkiConnect 把词语和句子存入 Anki。

隐私优先
• 已掌握的词、复习记录和收藏的句子都保存在你的浏览器里，可随时导出备份。
• 只有一个意思的词由 Inlay 内置词典处理，不会发送到任何地方。
• Gmail、Google 文档、GitHub 以及常见银行和支付网站默认关闭。代码和输入框永远不会被改动，一键即可还原页面。

免费、Pro 或自带密钥
• 免费版：通过 Inlay Cloud 查询单词和短语的释义，每日有额度，无需注册。
• Inlay Pro（每月 $4.99 或每年 $39）：按你的词汇量挑选整句和整段，无需配置 API 密钥。可免费试用 10 句。
• 自带密钥：连接 DeepSeek、Gemini、OpenAI、OpenRouter、Claude 或本地模型，所有模式全部开放，费用由你的服务商结算。

隐私政策：https://zhenzhu.app/inlay/privacy.html
由 Mac 弹窗词典 Zhenzhu 出品。
```

#### ja

```
いつも読んでいるページで、外国語を学ぶ。

Inlay は、閲覧中の英語のページにある単語のいくつかを、学習中の言語に置き換えます。レベルはあなたに合わせ、意味は文脈に合ったものを選びます。現在は日本語と中国語に対応しています。

しくみ
• レベル（ゼロから JLPT N1、HSK 6 まで）を選ぶと、知っている語彙の一歩先の単語が入ります。
• 置き換える範囲を選べます：単語、フレーズ、文全体、段落。量も少なめから多めまで調整できます。
• 単語にカーソルを合わせるかタップすると、読み・この文での意味・「覚えた」や保存のショートカットが表示されます。
• ページ上で FSRS による間隔反復の復習ができ、AnkiConnect で単語や文を Anki に保存できます。

プライバシー重視
• 覚えた単語、復習履歴、保存した文はブラウザの中に保存されます。いつでもバックアップを書き出せます。
• 意味が一つしかない単語は Inlay 内蔵の辞書で処理され、外部には送信されません。
• Gmail、Google ドキュメント、GitHub、主要な銀行・決済サイトは初期設定でオフ。コードや入力欄には一切手を加えず、ワンクリックで元のページに戻せます。

無料、Pro、または自分の API キー
• 無料：Inlay Cloud で単語とフレーズの意味を調べられます（1 日の上限あり）。アカウント不要。
• Inlay Pro（月額 $4.99 または年額 $39）：語彙に合わせて選んだ文や段落を表示。API キーの設定は不要。10 文まで無料で試せます。
• 自分のキー：DeepSeek、Gemini、OpenAI、OpenRouter、Claude、ローカルモデルに接続すると全モードが使え、料金は各プロバイダーに支払います。

プライバシーポリシー：https://zhenzhu.app/inlay/privacy.html
Mac 用ポップアップ辞書 Zhenzhu の開発チームが制作。
```

#### ko

```
평소 읽는 페이지에서 외국어를 배우세요.

Inlay는 보고 있는 영어 페이지의 단어 몇 개를 배우는 언어로 바꿔 줍니다. 난이도는 내 수준에 맞추고, 뜻은 문장 맥락에 맞게 고릅니다. 현재 일본어와 중국어를 지원합니다.

사용 방법
• 수준(처음 시작부터 JLPT N1, HSK 6까지)을 고르면 아는 어휘보다 한 단계 위의 단어가 들어갑니다.
• 바꿀 범위를 고르세요: 단어, 구, 문장 전체 또는 문단, 양도 적게부터 많게까지.
• 단어에 마우스를 올리거나 탭하면 카드가 열립니다: 읽는 법, 이 문장에서의 뜻, 아는 단어로 표시하거나 저장하는 단축키.
• 페이지에서 바로 FSRS 간격 반복으로 복습하거나, AnkiConnect로 단어와 문장을 Anki에 저장하세요.

개인정보 보호 우선
• 아는 단어, 복습 기록, 저장한 문장은 브라우저 안에 남습니다. 언제든 백업을 내보낼 수 있습니다.
• 뜻이 하나뿐인 단어는 Inlay에 내장된 사전으로 처리되며 어디에도 전송되지 않습니다.
• Gmail, Google 문서, GitHub와 주요 은행·결제 사이트는 기본으로 꺼져 있습니다. 코드와 입력란은 건드리지 않으며, 클릭 한 번이면 페이지가 원래대로 돌아옵니다.

무료, Pro 또는 내 API 키
• 무료: Inlay Cloud로 단어와 구의 뜻을 확인합니다(하루 사용량 제한). 계정이 필요 없습니다.
• Inlay Pro(월 $4.99 또는 연 $39): 내 어휘에 맞춰 고른 문장과 문단, API 키 설정 없이. 10문장 무료 체험.
• 내 키: DeepSeek, Gemini, OpenAI, OpenRouter, Claude 또는 로컬 모델을 연결하면 모든 모드가 열리고, 요금은 해당 제공자에게 냅니다.

개인정보처리방침: https://zhenzhu.app/inlay/privacy.html
Mac용 팝업 사전 Zhenzhu 제작.
```

#### es

```
Aprende un idioma con las páginas que ya lees.

Inlay cambia algunas palabras en inglés de las páginas que visitas por el idioma que estás aprendiendo, a tu nivel y con el significado que encaja en la frase. Hoy, japonés y chino.

CÓMO FUNCIONA
• Elige tu nivel (desde cero hasta JLPT N1 o HSK 6) e Inlay coloca las palabras justo por encima de lo que ya sabes.
• Elige cuánto: palabras sueltas, expresiones, frases completas o un párrafo, en poca o mucha cantidad.
• Pasa el cursor o toca una palabra para ver su tarjeta: lectura, significado en esta frase y atajos para marcarla como sabida o guardarla.
• Repasa con repetición espaciada FSRS en la propia página o guarda palabras y frases en Anki con AnkiConnect.

PRIVADO DESDE EL DISEÑO
• Tus palabras sabidas, repasos y frases guardadas se quedan en tu navegador. Exporta una copia cuando quieras.
• Las palabras con un solo significado se resuelven con diccionarios incluidos en Inlay y nunca se envían.
• Gmail, Google Docs, GitHub y los sitios habituales de bancos y pagos están desactivados por defecto. Nunca toca el código ni los campos de texto, y un clic devuelve la página a su estado original.

GRATIS, PRO O CON TU PROPIA CLAVE
• Gratis: significados de palabras y expresiones con Inlay Cloud, con un límite diario. Sin cuenta.
• Inlay Pro (4,99 $/mes o 39 $/año): frases y párrafos elegidos según tu vocabulario, sin configurar ninguna clave API. Prueba 10 frases gratis.
• Tu propia clave: conecta DeepSeek, Gemini, OpenAI, OpenRouter, Claude o un modelo local y todos los modos quedan abiertos; pagas a tu proveedor.

Política de privacidad: https://zhenzhu.app/inlay/privacy.html
Hecho por Zhenzhu, el diccionario emergente para Mac.
```

### Graphics

| Asset | Size | Required | What to show |
|---|---|---|---|
| Store icon | 128×128 PNG | yes | `dist/icons/icon-128.png` |
| Screenshots | 1280×800 (or 640×400), 1–5 | yes | 1. An English article with a few Japanese words inlaid and the hover card open. 2. The same with Chinese. 3. The popup: level and Word / Phrase / Sentence / Paragraph depth. 4. A review on the page (FSRS buttons). 5. Settings: AI source cards (Inlay Cloud / own API key). |
| Small promo tile | 440×280 PNG/JPEG | yes | Inlay icon, name, one line: "Learn a language from the pages you already read". |
| Marquee | 1400×560 | no | Only needed if the store features it. |

Use pages with no personal data in the screenshots (no signed-in accounts, emails or tabs).

## 3. Privacy practices

**Single purpose**

```
Inlay helps people learn a language while they browse: it replaces a few words, phrases or sentences on the pages they read with the language they are learning, at their level, and lets them review those words.
```

**Permission justifications**

| Permission | Justification to paste |
|---|---|
| `storage` | Saves the learner's settings (level, language, display options, AI provider choice) and any API keys they enter, in the browser only. |
| `unlimitedStorage` | IndexedDB holds the built-in dictionary packs (several MB), the learner's known words, review history and saved sentences. Without it Chrome may evict this learning data when storage is low. |
| Host permissions (generativelanguage.googleapis.com, openrouter.ai, api.openai.com, api.anthropic.com, api.deepseek.com) | Sends the paragraph around an ambiguous word, or the sentence being translated, to the AI provider the learner picked with their own API key. Nothing is sent to a provider the learner did not choose. |
| Host permission api.inlay.zhenzhu.app | Inlay Cloud, the extension's own service: word meanings on the free plan, sentence translation for Pro, and account sign-in. |
| Optional host permissions (localhost, 127.0.0.1, [::1], https://*/*) | Requested at runtime only when the learner enters a custom or local model endpoint (for example Ollama on localhost), for that endpoint's origin. |
| Content script on all http, https and file pages | Inlay works on whatever page the learner reads: it reads the visible text to choose words at their level and inserts them inline. Sensitive sites (mail, docs, banking) are off by default, code and text fields are never modified, and the learner can pause any site with one click. |

**Remote code:** No, I am not using remote code. (All JavaScript is bundled in the package; the
extension only exchanges JSON with the APIs above.)

**Data usage** — tick:

- **Personally identifiable information** — the email address, only if the learner signs in for the trial or Pro.
- **Authentication information** — API keys the learner enters are stored locally and sent only to that provider; sign-in uses one-time email codes.
- **Website content** — text of the paragraphs or sentences sent for word meanings or translation.

Leave the others unticked (health, financial and payment — Polar handles payment outside the
extension — personal communications, location, web history, user activity).

Tick all three certifications (not sold to third parties, not used for unrelated purposes, not used
for creditworthiness).

**Privacy policy URL:** https://zhenzhu.app/inlay/privacy.html

## 4. Distribution

- **Payments:** Free of charge. (Pro is sold on the web through Polar; the store has no payment step.)
- **Visibility:** Unlisted for the first upload; switch to Public after installing from the store and checking sign-in, trial and checkout.
- **Regions:** All regions.

## 5. Test instructions (for the reviewer)

```
No account is needed. After installing, the onboarding page asks for the language to learn and a level; then open any English article (for example a Wikipedia page) and a few words appear in Japanese or Chinese. Hover a word to open its card.
The free plan covers word and phrase meanings. Sentence and Paragraph modes need Inlay Pro or the learner's own API key; to try Sentence mode, open Settings → Account, sign in with an email address (a 6-digit code is emailed) and turn on the 10-sentence free trial.
```

Turn on "Publish manually after approval" (deferred publishing) so you choose the release moment.

## 6. After the item exists

The store assigns the extension ID when the item is created, before review:

1. Add `chrome-extension://<id>` to `ALLOWED_ORIGINS` on the inlay-cloud Railway service (see `apps/inlay-cloud/DEPLOY.md`).
2. Replace `REPLACE_WITH_EXTENSION_ID` in `apps/inlay-site/public/index.html`, then run
   `node apps/inlay-site/scripts/publish-to-website.mjs` in the monorepo; it publishes the landing page and
   points https://zhenzhu.app/inlay at it.
3. After approval: install from the store and check sign-in, the trial, checkout and the page after checkout.

## Edge Add-ons

Same zip and texts in [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge). The Edge item
gets its own ID: add `chrome-extension://<edge-id>` to `ALLOWED_ORIGINS` as well.

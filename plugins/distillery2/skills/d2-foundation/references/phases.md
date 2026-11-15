# phase の順番の理由と細目

d2-foundation の phase について、本体 (SKILL.md) に書いていない理由と細目をまとめる。

## phase=all の順番の理由

| 順番 | 理由 |
|---|---|
| genCi は genConfig の後 | genCi が config.yaml を読むため |
| genQlty は F5 の最後 | qlty init の自動検出に、骨格 (package.json、言語ごとの設定ファイル)、workflow を見せるため。未追跡ファイルは一時的に `git add -N` して戻す。使っている組は config.yaml のティアから引く |
| F7 で `genQlty.js --refresh` を回す | qlty の提案は、その時点でリポにあるファイル種別で決まるため。npm install の後に、増えた分を足す (減らさない) |
| F7 は契約の骨格より前 | 契約の骨格が使う redocly が、F7 で入るため |

qlty の提案が変わる例:
lockfile が無いと osv-scanner が入らない。
python が増えると ruff が入る。

各 UC の integrate の後は、d2-run が同じ `--refresh` を回す。

## 依存の向きの検査の道具 (F2)

`genArchTests.js` は、機械チェックの ADR の `checks.repo.arch` で作る生成物を決める。
書いていなければ、ティアの言語の組の既定を使う (TypeScript は `dependency-cruiser`、bash は `text`、混ざれば両方)。

| `checks.repo.arch` | 作る生成物 | 検査のコマンド (`commands.arch_test`) |
|---|---|---|
| `dependency-cruiser` | `.dependency-cruiser.cjs` | `npx depcruise ...` (JS/TS の import を見る) |
| `text` | `scripts/arch-text-check.mjs` | `node scripts/arch-text-check.mjs` (文字で見る。依存なし) |
| `[dependency-cruiser, text]` | 両方 | 両方を回し、どちらかが落ちれば落ちる |
| `none` | どちらも作らない | 回さない |

選ばなかった方の生成物が残っていたら、`genArchTests.js` が消す。

`text` (文字ベースの検査) の決まり:

- 読むのは、言語の組 (`d2-common/profiles/<名前>/profile.json`) に `arch.text` があるティアだけである。対象のファイル・コメント・定義・読み込み文の書き方は `arch.text` が持つ。言語を足すときは、組に `arch.text` を足す
- 依存は 2 通りで拾う。読み込み文 (bash なら `source` / `.`) を解決したものと、関数の定義に対するほかのファイルからの同じ名前の参照である
- 変数入りの読み込み先は、最後の固定の部分 (`/domain/x.sh`) を、ティアの中のファイルのパスの末尾と突き合わせる
- 解決できない読み込み文は失敗にする。利用者の設定ファイルのように検査の外に置く読み込みは、同じ行かすぐ上のコメントに `arch-text-ignore` と書く
- 規則は `.dependency-cruiser.cjs` と同じ ADR の `rules[].arch_test` (`forbid` は違反で exit 1、`allow` は一覧に無い依存を警告)
- `--output json` は dependency-cruiser の JSON と同じ形 (`modules[].source`・`dependencies[].resolved`・`summary.violations`) で出す
- `text` を選んだのに `arch.text` を持つティアが無いとき、`text` だけを選んだのに `arch.text` の無いティアがあるときは、`validateAdr.js` と `genArchTests.js` が誤りにする

## .qlty/qlty.toml の作り方 (F5)

`.qlty/qlty.toml` は、**qlty 自身の提案 (`qlty init --dry-run`) を土台**にする。
そこに distillery2 の上乗せを足す。
上乗せは、検査器の版の固定、生成物の除外、radarlint を low にすることである。
版を固定する検査器は、使っている言語ごとの組が決める (TypeScript の組は biome を lockfile の版に固定する。bash の組は固定しない)。
qlty CLI が無ければ、固定リストを使う。
固定リストは、使っている組の予備の検査器 (`profile.json` の `qlty.plugins`) と、どの言語でも入れる検査器 (actionlint、zizmor、trufflehog、osv-scanner) である。

| 組 | 予備の検査器 |
|---|---|
| typescript | biome、radarlint-js |
| bash | shellcheck、shfmt |
| 組が無い言語 | なし (どの言語でも入れる検査器だけ) |

文字ベースの依存の検査器 (`scripts/arch-text-check.mjs`) を作る構成では、これを生成物として対象から外す。
外す場所は、qlty の `[[exclude]]` と、TypeScript の組の `biome.json` の `files.includes` である。
生成物は作り直して鮮度を見るので、整形すると差分になるためである。
既にある `biome.json` には、genSkeleton がこの除外だけを足す。検査器を作らない構成には足さない。

## テストの方式で決まる依存 (F5)

ルートの package.json の devDependencies は、テストの方式 (テスト方針の ADR の `testing`) に合わせる。
表は genSkeleton.js の `TESTING_PACKAGES` にある。種類を足すときは、そこに 1 行足す。

| 方式 | 入れる依存 |
|---|---|
| どの構成でも | cucumber-js |
| `steps: typescript` | tsx、typescript、@types/node |
| `steps: javascript` | なし |
| `drivers` に `http` | supertest、@types/supertest |
| `db: pglite` | pglite |
| `db: postgres-temp`・`none` | なし (PostgreSQL は CI の準備で入れる。[ci.md](ci.md)) |

言語の組が決める依存 (TypeScript の組の vitest・biome など) は、その組のティアがあるときに足す。
TypeScript の組は、backend のティアがあれば、http のドライバが無くても supertest を入れる (生成される契約テストが使うため)。

## 依存の導入 (F7)

`installTierPackages.js` は、ティア構成の ADR の `tiers[].packages` と `dev_packages` を、ティアの package.json に入れる。
対象は、組の `package_manager` が npm のティア (TypeScript の組) だけである。
bash の組のティアと、組が無い言語のティアに `packages` が書いてあれば、誤りで止まる。
その言語の依存は、機械チェックの ADR の `checks.ci.setup` (CI) に書く。
`npm install` そのものは、どの構成でも回す (ルートの package.json がシナリオの道具を持つため)。

## F6 と画面の土台の CSS

画面の土台の `src/styles.css` は、F5 では Tailwind を直接読む形で置かれる。
importUi が `packages/ui/entry.css` を書けたときだけ、画面部品を読む形に替わる。
そのため、F6 を飛ばしても build は通る。

importUi の出力の `css:` が `none` になるのは、次のどれかのときである。

- 取り込み元の Tailwind の CSS が 0 本である
- 取り込み元の Tailwind の CSS が 2 本以上ある
- 取り込み元に、同じ名前の `entry.css` がある

`none` のときは、画面部品の色や書体が画面に効かない。
d2-design の出力を課題にする。
d2-design の出力は、Tailwind を `@import` する CSS がちょうど 1 本であることが期待である。

## F4 と F6 の受け渡し

**F4 (契約テスト)**: d2-foundation が回すのは骨格分だけである (phase=finish)。
スクリプトは d2-contract のものである。
`<skills>/d2-contract/scripts/genContractTests.js` が `apps/<provider>/test/contract/` を生成する。
UC ごとの契約テストは、d2-contract mode=uc が持つ。
`genRdbDdl.js` による `apps/<datastore_owner>/migrations/*.sql` と DB 契約テストも、d2-contract mode=uc が持つ。

**F6**: d2-design が Storybook の出力を出した後に、phase=finish の中で回す。

`packages/test-support/README.md` が、composition root (`apps/<backend>/src/test-app.ts`) の契約を書く。
composition root は、実装者 (d2-implement mode=integrate) が結線する。

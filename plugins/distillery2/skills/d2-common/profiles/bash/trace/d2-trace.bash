# shellcheck shell=bash disable=SC1003,SC2016
# d2-trace.bash — bash の外付けの計装 (distillery2 の bash の組)
#
# 対象のコードを 1 行も変えずに、関数の出入りと psql の呼び出しを「実行の記録」(1 行 1 JSON の .jsonl) に書く。
# 記録の形は d2-asbuilt/references/asbuilt-format.md の「実行の記録の形」の 2 行式 (入口で開始の行、出口で完了の行)。
#
# 使い方 (テストの土台が、対象のコマンドを起動するときの環境変数に足す):
#   BASH_ENV=<このファイル>                  bash は、スクリプトを起動するたびにこのファイルを先に読む
#   D2_TRACE_FILE=<書き込む .jsonl>          無ければ何もしない
#   D2_TRACE_SCENARIO=<uc_slug>#<シナリオ名>  記録の scenario
#   D2_TRACE_TIERS="facade=facade,ops=ops"   <ティアの id>=<フォルダ> をカンマで並べる。相対パスは D2_TRACE_ROOT から数える
#   D2_TRACE_ROOT=<リポのルート>             無ければ、最初に読み込んだプロセスの作業フォルダ (子プロセスへ引き継ぐ)
#   D2_TRACE_SRC=src                         レイヤのフォルダの親の名前 (<フォルダ>/src/<layer>/...)。既定 src
#   D2_TRACE_LOAD=1                          読み込み (source) の最中に呼ばれた関数も記録する。既定は記録しない
#   D2_TRACE_PARENT                          今の span の番号。計装が子プロセスへ渡すために export する (土台が親を渡すのにも使える)
#
# 記録するもの:
#   - ファイルが D2_TRACE_TIERS のどれかのフォルダの下にある関数 (kind: call)。
#     meta.tier = ティアの id、meta.layer = <フォルダ>/src/<layer>/... の <layer> (src の下でなければ付けない)、
#     meta.component = ファイル名 (拡張子なし)、meta.fn = 関数名、name = <component>.<fn>、meta.args = 引数の数。
#     戻り値が 0 でなければ完了の行に meta.rc (bash は真偽の意味で非 0 を返すので、result は ok のまま)
#   - プロセスごとに、スクリプト自身を表す根の span (スクリプトがティアのフォルダの下にあるときだけ。完了の行は書かない。読み手が閉じる)
#   - psql の呼び出しの -c <sql> と -f <file> (kind: db.query)。終了コードが 0 でなければ meta.result: error
#
# 外付けでは取れないもの・計装が外れる場合:
#   - bash 5 未満 (EPOCHREALTIME が無い) では何もしない。macOS の /bin/bash は 3.2 なので、#!/bin/bash のスクリプトは記録されない
#   - sh で起動したスクリプト、bash 以外の言語の子プロセス (BASH_ENV を読まない)
#   - 対象が自分で DEBUG / RETURN の trap を張ると、計装の trap が置き換わり、それ以降の関数は記録されない (bats のテスト本体など)
#   - exit で終わった関数と、set -e で途中終了した関数は完了の行が無い (読み手が result: exit で閉じる)
#   - 読み込み (source) の中から呼ばれた関数。入口のスクリプトが本体を source して、その中で main を呼ぶ作りでは何も記録されない
#     (D2_TRACE_LOAD=1 で記録する)
#   - psql を `command psql` や絶対パスで呼ぶ場合、標準入力やヒアドキュメントで渡した SQL、対象が自分で psql という関数を定義した場合
#   - `return $(...)` や `return $((...))` のように、番号・変数以外で返した戻り値 (rc を付けない)
#   - シンボリックリンクは解決しない (ティアのフォルダとスクリプトのパスは、文字列として比べる)
#
# 行の長さ: 1 行が 1024 バイトを超えると、同時に書く別プロセスの行と混ざることがある (bash の printf が 1024 バイトごとに書き出す)。
#   psql の SQL は 1 行が 1000 バイトに収まるよう後ろを切る (meta.sql_truncated: true。表の名前は切る前の先頭 4000 字から拾う)。
#   関数の行は切らない (シナリオ名と関数名を合わせて 700 バイトを超えるような名前のときだけ、混ざりうる)
#
# 対象から見える違い (これ以外の動きは変えない):
#   - `$-` に T (functrace) が入る。`trap -p` に DEBUG と RETURN が出る。`$_` が変わる
#   - `__d2_` で始まる変数と関数、psql という関数、環境変数 D2_TRACE_FILE / D2_TRACE_ROOT / D2_TRACE_PARENT (絶対パスにして export する)
#   - set -x の出力に、計装の trap の中のコマンドが混ざる
#   - 対象が functrace を切っても (set +T)、記録中の関数の出口と psql の包みの出口で入れ直す
#
# 速さ: DEBUG の trap がコマンドごとに走るので、外部コマンドを呼ばずに bash の中だけで回る処理は数倍遅くなる
#   (実測の目安: コマンド 1 つにつき数マイクロ秒、記録する関数の呼び出し 1 回につき 0.3 ミリ秒前後)。
#   外部コマンドを呼ぶふつうのスクリプトでは 1〜2 割の増加。時間の上限を確かめるテストは、計装を付けずに回す
#
# 計装の中の決まり: 変数と関数は `__d2_` で始める (関数の中の local も。対象の変数を隠さないため)。
# 失敗しうるコマンドは必ず `||` か `if` の中に置く (set -e)。未設定の変数は `${x-}` で読む (set -u)。
# `[[ =~ ]]` は使わない (対象の BASH_REMATCH を壊す)。コマンド置換 `$(...)` は使わない (fork が要り、trap が子に入る)。
# DEBUG の trap はコマンドごとに走り、bash は trap の文字列を毎回読み直す。文字列は短くし、まれな場合だけ関数を呼ぶ。

[[ -n ${D2_TRACE_FILE-} ]] || return 0
[[ -n ${EPOCHREALTIME-} ]] || return 0
[[ -z ${__d2_on-} ]] || return 0

__d2_on=1
__d2_depth=1             # 今の呼び出しの深さ (${#BASH_SOURCE[@]})。スクリプトの最上位は 1
__d2_rootp=0             # 1 の間は、スクリプト自身を表す根の span をまだ書いていない
__d2_last=0              # 最後に振った番号
__d2_rc=0                # RETURN の trap に入った時点の $?
__d2_rd=0                # 直近の return コマンドの深さ
__d2_rn=0                # その深さで return コマンドを見た回数
__d2_rt=''               # その return コマンドの文字列 (BASH_COMMAND の控え)
__d2_rg=0                # RETURN の trap に入った時点の、この深さの return の回数
__d2_thr=0               # return で戻ったと判定する回数 (読み込み時に実測する。0 以下は判定できない)
__d2_sr=0                # source が終わった直後の深さ (その深さの RETURN は関数の出口ではない)
__d2_seqs=()             # 深さ → 記録中の span の番号 (記録しない関数は空)
__d2_par=()              # 深さ → その span に入る前の親
__d2_pid=()              # 深さ → span を開始したプロセス
__d2_kind=()             # 深さ → s (source の段)
__d2_load=()             # 深さ → 1 (その段か下の段が source)
__d2_tid=()              # ティアの id
__d2_tdir=()             # ティアのフォルダ (絶対パス。末尾 /)
declare -A __d2_files=() # スクリプトのパス → 下の配列の番号。ティアの外は "-"
__d2_fa=()               # 番号 → 開始の行の、関数名の前の部分 (,"kind":"call","name":"<component>.)
__d2_fb=()               # 番号 → 開始の行の、関数名の間の部分 (","meta":{"tier":...,"component":"<component>","fn":")
__d2_fm=()               # 番号 → "tier<US>layer<US>component<US>ファイル名" (JSON の文字列の中身にしたもの)
__d2_n=0 __d2_t='' __d2_j='' __d2_r='' __d2_ct='' __d2_cl='' __d2_cc='' __d2_cb='' __d2_tb=''
__d2_cutf=0 __d2_file='' __d2_scj='' __d2_srcname='' __d2_ldall=0 __d2_tz='' __d2_tsec='' __d2_tfmt=''

# $1 を JSON の文字列の中身にする → __d2_j
__d2_esc() {
  __d2_j=$1
  case $__d2_j in
    *[\\\"[:cntrl:]]*) ;;
    *) return 0 ;;
  esac
  local __d2_b='\' __d2_q='"'
  __d2_j=${__d2_j//"$__d2_b"/"$__d2_b$__d2_b"}
  __d2_j=${__d2_j//"$__d2_q"/"$__d2_b$__d2_q"}
  __d2_j=${__d2_j//$'\n'/"${__d2_b}n"}
  __d2_j=${__d2_j//$'\t'/"${__d2_b}t"}
  __d2_j=${__d2_j//$'\r'/"${__d2_b}r"}
  __d2_j=${__d2_j//[[:cntrl:]]/ }
}

# $1 を JSON の文字列の中身にし、$2 (行の残りの部分) と合わせて 1 行が 1000 バイトに収まるよう後ろを切る → __d2_j。切ったら __d2_cutf=1。
# bash の printf は 1024 バイトごとに書き出すので、それより長い行は、同時に書く別プロセスの行と混ざる (実測)。
# バイト数で数えるために、この関数の中だけロケールを C にする (対象と子プロセスのロケールは変えない)
__d2_fit() {
  local LC_ALL=C
  local __d2_s=$1 __d2_max=$((1000 - ${#2}))
  __d2_cutf=0
  [[ $__d2_max -gt 0 ]] || __d2_max=0
  if [[ ${#__d2_s} -gt $__d2_max ]]; then
    __d2_s=${__d2_s:0:__d2_max}
    __d2_cutf=1
  fi
  __d2_esc "$__d2_s"
  while [[ ${#__d2_j} -gt $__d2_max && ${#__d2_s} -gt 0 ]]; do
    if [[ $((${#__d2_j} - __d2_max)) -ge ${#__d2_s} ]]; then __d2_s=''; else __d2_s=${__d2_s:0:${#__d2_s}-(${#__d2_j} - __d2_max)}; fi
    __d2_cutf=1
    __d2_esc "$__d2_s"
  done
}

# パスを絶対パスにし、. と .. を畳む → __d2_r ($2 = 相対パスの起点。既定は今の作業フォルダ)
__d2_norm() {
  local __d2_rest=$1 __d2_seg
  local -a __d2_out=()
  [[ $__d2_rest == /* ]] || __d2_rest=${2:-$PWD}/$__d2_rest
  while [[ -n $__d2_rest ]]; do
    __d2_seg=${__d2_rest%%/*}
    if [[ $__d2_rest == */* ]]; then __d2_rest=${__d2_rest#*/}; else __d2_rest=''; fi
    case $__d2_seg in
      '' | .) ;;
      ..) [[ ${#__d2_out[@]} -eq 0 ]] || unset '__d2_out[-1]' ;;
      *) __d2_out+=("$__d2_seg") ;;
    esac
  done
  __d2_r=''
  for __d2_seg in "${__d2_out[@]}"; do __d2_r+=/$__d2_seg; done
  [[ -n $__d2_r ]] || __d2_r=/
}

# スクリプトのパスからティア・レイヤ・部品の名前を決める → __d2_ct (ティアの外なら空) / __d2_cl / __d2_cc / __d2_cb (ファイル名)
__d2_classify() {
  __d2_ct='' __d2_cl='' __d2_cc='' __d2_cb=''
  [[ -n $1 ]] || return 0
  local __d2_v=${__d2_files[$1]-} __d2_u=$'\037'
  if [[ -z $__d2_v ]]; then
    local __d2_p __d2_k __d2_best=-1 __d2_len=0 __d2_rel __d2_base __d2_comp __d2_layer='' __d2_m
    __d2_norm "$1"
    __d2_p=$__d2_r
    for ((__d2_k = 0; __d2_k < ${#__d2_tdir[@]}; __d2_k += 1)); do
      if [[ $__d2_p == "${__d2_tdir[__d2_k]}"* && ${#__d2_tdir[__d2_k]} -gt $__d2_len ]]; then
        __d2_best=$__d2_k
        __d2_len=${#__d2_tdir[__d2_k]}
      fi
    done
    if [[ $__d2_best -lt 0 ]]; then
      __d2_v=-
    else
      __d2_rel=${__d2_p:__d2_len}
      __d2_base=${__d2_p##*/}
      __d2_comp=${__d2_base%.*}
      [[ -n $__d2_comp ]] || __d2_comp=$__d2_base
      if [[ $__d2_rel == "$__d2_srcname"/*/* ]]; then
        __d2_layer=${__d2_rel#"$__d2_srcname"/}
        __d2_layer=${__d2_layer%%/*}
      fi
      __d2_esc "${__d2_tid[__d2_best]}"
      __d2_m=$__d2_j$__d2_u
      __d2_p='","meta":{"tier":"'$__d2_j'"'
      __d2_esc "$__d2_layer"
      __d2_m+=$__d2_j$__d2_u
      [[ -z $__d2_j ]] || __d2_p+=',"layer":"'$__d2_j'"'
      __d2_esc "$__d2_comp"
      __d2_m+=$__d2_j$__d2_u
      __d2_p+=',"component":"'$__d2_j'","fn":"'
      __d2_v=${#__d2_fm[@]}
      __d2_fa[__d2_v]=',"kind":"call","name":"'$__d2_j.
      __d2_fb[__d2_v]=$__d2_p
      __d2_esc "$__d2_base"
      __d2_fm[__d2_v]=$__d2_m$__d2_j
    fi
    __d2_files[$1]=$__d2_v
  fi
  [[ $__d2_v != - ]] || return 0
  __d2_v=${__d2_fm[__d2_v]}
  __d2_ct=${__d2_v%%"$__d2_u"*}
  __d2_v=${__d2_v#*"$__d2_u"}
  __d2_cl=${__d2_v%%"$__d2_u"*}
  __d2_v=${__d2_v#*"$__d2_u"}
  __d2_cc=${__d2_v%%"$__d2_u"*}
  __d2_cb=${__d2_v#*"$__d2_u"}
}

# 次の番号と今の時刻 → __d2_n / __d2_t
# 番号 = (マイクロ秒の時刻 mod 2^42) * 1000 + (プロセス番号 mod 1000)。開始順に並び、同時に動く別プロセスとも重ならない。
# 2^53 に収めるために時刻を約 50 日で折り返すので、番号が意味を持つのは 1 つのファイルの中だけ。
__d2_tick() {
  local __d2_e=${EPOCHREALTIME-0.000000}
  __d2_n=$(((10#${__d2_e/[.,]/} % 4398046511104) * 1000 + BASHPID % 1000))
  [[ $__d2_n -gt $__d2_last ]] || __d2_n=$((__d2_last + 1000))
  __d2_last=$__d2_n
  if [[ ${__d2_e%[.,]*} != "$__d2_tsec" ]]; then
    __d2_tsec=${__d2_e%[.,]*}
    printf -v __d2_tfmt '%(%Y-%m-%dT%H:%M:%S)T' "$__d2_tsec"
  fi
  __d2_e=${__d2_e#*[.,]}000
  __d2_t=$__d2_tfmt.${__d2_e:0:3}$__d2_tz
}

# 1 行を追記する (失敗しても対象の出力と終了コードを変えない)
__d2_w() {
  { printf '%s\n' "$1" >>"$__d2_file"; } 2>/dev/null || :
}

# 記録中の span を閉じる ($1 = 深さ、$2 = 戻り値。空なら不明)
__d2_close() {
  local __d2_l
  if [[ ${__d2_pid[$1]-} == "$BASHPID" ]]; then
    __d2_tick
    __d2_l='{"ev":"e","seq":'${__d2_seqs[$1]}',"seq_end":'$__d2_n',"ts_end":"'$__d2_t'","meta":{"result":"ok"'
    [[ -z $2 || $2 == 0 ]] || __d2_l+=',"rc":'$2
    { printf '%s}}\n' "$__d2_l" >>"$__d2_file"; } 2>/dev/null || :
    if [[ -n ${__d2_par[$1]-} ]]; then export D2_TRACE_PARENT=${__d2_par[$1]}; else unset D2_TRACE_PARENT; fi
  fi
  __d2_seqs[$1]=''
}

# DEBUG の trap から、深さが変わったときか、return コマンドの直前にだけ呼ばれる
# ($1 = 今の関数の引数の数、$2 = 今の深さ、$3 = これから実行するコマンド)。必ず 0 を返す (extdebug の下で、対象のコマンドを飛ばさない)
__d2_dbg() {
  case $3 in
    return*)
      # return コマンドを数える (戻り値を __d2_ret が読むため)
      if [[ $__d2_rd -eq $2 ]]; then __d2_rn=$((__d2_rn + 1)); else __d2_rd=$2 __d2_rn=1; fi
      __d2_rt=$3
      [[ $2 -ne $__d2_depth ]] || return 0
      ;;
  esac
  local __d2_d=$2 __d2_i __d2_x __d2_fn __d2_l __d2_s __d2_v
  if [[ $__d2_rootp == 1 ]]; then
    __d2_rootp=0
    [[ $__d2_d -ne 1 ]] || __d2_root "$1"
  fi
  if [[ $__d2_d -lt $__d2_depth ]]; then
    # 戻った。関数の出口は RETURN の trap が閉じている。閉じていないもの (RETURN の trap が外された) はここで閉じる
    for ((__d2_i = __d2_depth; __d2_i > __d2_d; __d2_i -= 1)); do
      [[ -z ${__d2_seqs[__d2_i]-} || ${__d2_seqs[__d2_i]-} == probe ]] || __d2_close "$__d2_i" ''
      __d2_seqs[__d2_i]='' __d2_load[__d2_i]=''
    done
    # 直前まで source の段にいたなら、この深さの次の RETURN は source の終わり (関数の出口ではない)
    [[ ${__d2_kind[__d2_d + 1]-} != s ]] || __d2_sr=$__d2_d
    for ((__d2_i = __d2_depth; __d2_i > __d2_d; __d2_i -= 1)); do __d2_kind[__d2_i]=''; done
  else
    for ((__d2_i = __d2_depth + 1; __d2_i <= __d2_d; __d2_i += 1)); do
      __d2_x=$((__d2_d - __d2_i + 1))
      __d2_fn=${FUNCNAME[__d2_x]-}
      __d2_seqs[__d2_i]='' __d2_kind[__d2_i]='' __d2_load[__d2_i]=${__d2_load[__d2_i - 1]:-0}
      case $__d2_fn in
        source)
          # 読み込みの段。ここで作業フォルダが変わる前に、ファイルの分類を済ませておく
          __d2_kind[__d2_i]=s __d2_load[__d2_i]=1
          __d2_classify "${BASH_SOURCE[__d2_x]-}"
          continue
          ;;
        __d2_probe)
          __d2_seqs[__d2_i]=probe
          continue
          ;;
        '' | __d2_*) continue ;;
        main)
          # スクリプトの最上位 (bash が main と呼ぶ、いちばん下の段)。main という名前の関数とは段の位置で見分ける
          [[ $__d2_x -ne $((${#FUNCNAME[@]} - 1)) ]] || continue
          ;;
      esac
      [[ ${__d2_load[__d2_i]} == 0 || $__d2_ldall == 1 ]] || continue
      # ファイルの分類 (2 回め以降は表を引くだけ)
      __d2_s=${BASH_SOURCE[__d2_x]-}
      [[ -n $__d2_s ]] || continue
      __d2_v=${__d2_files[$__d2_s]-}
      if [[ -z $__d2_v ]]; then
        __d2_classify "$__d2_s"
        __d2_v=${__d2_files[$__d2_s]-}
      fi
      [[ $__d2_v != - ]] || continue
      case $__d2_fn in
        *[\\\"[:cntrl:]]*)
          __d2_esc "$__d2_fn"
          __d2_fn=$__d2_j
          ;;
      esac
      __d2_tick
      __d2_l='{"ev":"b","seq":'$__d2_n
      case ${D2_TRACE_PARENT-} in
        '' | *[!0-9]*) __d2_par[__d2_i]='' ;;
        *)
          __d2_par[__d2_i]=$D2_TRACE_PARENT
          __d2_l+=',"parent":'$D2_TRACE_PARENT
          ;;
      esac
      __d2_l+=$__d2_scj',"ts":"'$__d2_t'"'${__d2_fa[__d2_v]}$__d2_fn${__d2_fb[__d2_v]}$__d2_fn'"'
      [[ $__d2_i -ne $__d2_d ]] || __d2_l+=',"args":'$1
      { printf '%s}}\n' "$__d2_l" >>"$__d2_file"; } 2>/dev/null || :
      __d2_seqs[__d2_i]=$__d2_n __d2_pid[__d2_i]=$BASHPID
      export D2_TRACE_PARENT=$__d2_n
    done
  fi
  __d2_depth=$__d2_d
  return 0
}

# RETURN の trap から、その深さに記録中の span があるときだけ呼ばれる (functrace を切った状態で呼ぶ。中では trap が走らない)
__d2_ret() {
  local __d2_d=$((${#BASH_SOURCE[@]} - 1)) __d2_v=$__d2_rc __d2_g=$__d2_rg __d2_c=$__d2_rt __d2_a
  if [[ ${__d2_seqs[__d2_d]-} == probe ]]; then
    # 読み込み時の実測。return で戻ったときに、RETURN の trap の入口で数えた回数を覚える
    __d2_thr=$__d2_g
    [[ $__d2_thr -gt 0 ]] || __d2_thr=-1
    __d2_seqs[__d2_d]=''
    return 0
  fi
  # source の終わりは関数の出口ではない
  [[ $__d2_sr -ne $__d2_d && ${__d2_kind[__d2_d + 1]-} != s ]] || return 0
  # 戻り値。RETURN の trap の中の $? は、return コマンドを実行する前の値。return の引数は、DEBUG の trap が控えた
  # return コマンドの文字列から読む。関数が最後まで走って戻ったときは、控えが前の return のままなので、
  # この深さで return を見た回数で見分ける (return で戻ると、return の直前と RETURN の trap の入口の 2 回見える)
  if [[ $__d2_c == return || $__d2_c == 'return '* ]]; then
    if [[ $__d2_thr -gt 0 && $__d2_g -ge $__d2_thr ]]; then
      __d2_a=${__d2_c#return}
      __d2_a=${__d2_a#"${__d2_a%%[![:space:]]*}"}
      __d2_a=${__d2_a%"${__d2_a##*[![:space:]]}"}
      case $__d2_a in
        '' | '$?' | '"$?"') ;;
        -[0-9]* | *[!0-9]*)
          __d2_a=${__d2_a#\"}
          __d2_a=${__d2_a%\"}
          case $__d2_a in
            -*) case ${__d2_a#-} in '' | *[!0-9]*) __d2_v='' ;; *) __d2_v=$__d2_a ;; esac ;;
            '${'*'}')
              __d2_a=${__d2_a#'${'}
              __d2_a=${__d2_a%'}'}
              __d2_v=var
              ;;
            '$'*)
              __d2_a=${__d2_a#'$'}
              __d2_v=var
              ;;
            *) case $__d2_a in '' | *[!0-9]*) __d2_v='' ;; *) __d2_v=$__d2_a ;; esac ;;
          esac
          if [[ $__d2_v == var ]]; then
            # 変数で返した (return "$rc")。戻る関数の local はまだ見える
            case $__d2_a in
              '' | [0-9]* | *[!A-Za-z0-9_]*) __d2_v='' ;;
              *)
                __d2_v=${!__d2_a-}
                case ${__d2_v#-} in '' | *[!0-9]*) __d2_v='' ;; esac
                ;;
            esac
          fi
          ;;
        *) __d2_v=$__d2_a ;;
      esac
    elif [[ $__d2_thr -le 0 ]]; then
      __d2_v=''
    fi
  fi
  [[ -z $__d2_v ]] || __d2_v=$((__d2_v & 255))
  __d2_close "$__d2_d" "$__d2_v"
}

__d2_probe() {
  return 0
}

# SQL から表の名前を拾う (FROM / JOIN / INTO / UPDATE の次の語) → __d2_tb (JSON の配列の中身)
__d2_tables() {
  local __d2_s=$1 __d2_w1 __d2_lw __d2_take=0 __d2_seen=' '
  __d2_tb=''
  __d2_s=${__d2_s//[,;\)]/ }
  while [[ -n $__d2_s ]]; do
    __d2_w1=${__d2_s%%[[:space:]]*}
    if [[ $__d2_s == *[[:space:]]* ]]; then __d2_s=${__d2_s#*[[:space:]]}; else __d2_s=''; fi
    [[ -n $__d2_w1 ]] || continue
    __d2_lw=${__d2_w1,,}
    if [[ $__d2_take == 1 ]]; then
      __d2_take=0
      case $__d2_lw in
        only) __d2_take=1 ;;
        set | select | lateral | of | nowait | skip | '('*) ;;
        *)
          __d2_w1=${__d2_w1//[\"\`]/}
          __d2_w1=${__d2_w1%%[!A-Za-z0-9_.]*}
          case $__d2_w1 in
            [A-Za-z_]*)
              if [[ $__d2_seen != *" $__d2_w1 "* ]]; then
                __d2_seen+="$__d2_w1 "
                __d2_tb+=${__d2_tb:+,}'"'$__d2_w1'"'
              fi
              ;;
          esac
          ;;
      esac
      [[ $__d2_take == 1 ]] || continue
    fi
    case $__d2_lw in
      from | join | into | update) __d2_take=1 ;;
    esac
  done
}

# psql の包み。-c <sql> と -f <file> (標準入力でないもの) の SQL を db.query として記録し、本物の psql をそのままの引数で呼ぶ
psql() {
  local __d2_prc=0 __d2_k=1 __d2_o __d2_q __d2_m __d2_l __d2_par0=${D2_TRACE_PARENT-} __d2_tr=0
  # この中で呼ぶ計装の関数に trap が入らないよう、functrace を切る (戻る前に元に戻す)
  if [[ $- == *T* ]]; then
    __d2_tr=1
    set +T
  fi
  local -a __d2_sql=() __d2_src=() __d2_sq=()
  while [[ $__d2_k -le $# ]]; do
    __d2_o=${!__d2_k}
    __d2_k=$((__d2_k + 1))
    case $__d2_o in
      -c | --command | -f | --file)
        [[ $__d2_k -le $# ]] || break
        __d2_sql+=("${!__d2_k}")
        __d2_src+=("${__d2_o//-/}")
        __d2_k=$((__d2_k + 1))
        ;;
      --command=*)
        __d2_sql+=("${__d2_o#--command=}")
        __d2_src+=(c)
        ;;
      --file=*)
        __d2_sql+=("${__d2_o#--file=}")
        __d2_src+=(f)
        ;;
      -c?*)
        __d2_sql+=("${__d2_o#-c}")
        __d2_src+=(c)
        ;;
      -f?*)
        __d2_sql+=("${__d2_o#-f}")
        __d2_src+=(f)
        ;;
      -d | -h | -p | -U | -v | -o | -L | -F | -R | -P | -T | --dbname | --host | --port | --username | --set | --variable | --output | --log-file | --field-separator | --record-separator | --pset | --table-attr)
        __d2_k=$((__d2_k + 1))
        ;;
    esac
  done
  case $__d2_par0 in *[!0-9]*) __d2_par0='' ;; esac
  # 呼び出し元 (この関数を呼んだ関数のファイル) のティアと部品
  __d2_classify "${BASH_SOURCE[1]-}"
  __d2_m=''
  [[ -z $__d2_ct ]] || __d2_m=',"component":"'$__d2_cc'","tier":"'$__d2_ct'"'
  [[ -z $__d2_cl ]] || __d2_m+=',"layer":"'$__d2_cl'"'
  for ((__d2_k = 0; __d2_k < ${#__d2_sql[@]}; __d2_k += 1)); do
    __d2_q=${__d2_sql[__d2_k]}
    __d2_o=''
    if [[ ${__d2_src[__d2_k]} == f* ]]; then
      # ファイルの SQL。標準入力 (-) と読めないファイルは記録しない
      [[ $__d2_q != - && -f $__d2_q && -r $__d2_q ]] || continue
      __d2_esc "$__d2_q"
      __d2_o=',"file":"'$__d2_j'"'
      __d2_l=$__d2_q
      __d2_q=''
      { IFS= read -r -d '' -N 4000 __d2_q <"$__d2_l"; } 2>/dev/null || :
    fi
    # 先頭の空白と行コメントを外す (読み手は先頭の語で読み書きを分ける)
    while :; do
      __d2_q=${__d2_q#"${__d2_q%%[![:space:]]*}"}
      case $__d2_q in
        --*$'\n'*) __d2_q=${__d2_q#*$'\n'} ;;
        --*) __d2_q='' ;;
        *) break ;;
      esac
    done
    __d2_tables "${__d2_q:0:4000}"
    __d2_tick
    __d2_l='{"ev":"b","seq":'$__d2_n
    [[ -z $__d2_par0 ]] || __d2_l+=',"parent":'$__d2_par0
    __d2_l+=$__d2_scj',"kind":"db.query","name":"psql","ts":"'$__d2_t'","meta":{"sql":"'
    __d2_o='","tables":['$__d2_tb']'$__d2_m$__d2_o
    # 複数のプロセスが同じファイルに追記しても行が混ざらない長さに、SQL を切る
    __d2_fit "$__d2_q" "$__d2_l$__d2_o"',"sql_truncated":true}}'
    [[ $__d2_cutf == 0 ]] || __d2_o+=',"sql_truncated":true'
    __d2_w "$__d2_l$__d2_j$__d2_o}}"
    __d2_sq+=("$__d2_n")
  done
  command psql "$@" || __d2_prc=$?
  if [[ ${#__d2_sq[@]} -gt 0 ]]; then
    if [[ $__d2_prc == 0 ]]; then __d2_m='"result":"ok"'; else __d2_m='"result":"error","rc":'$__d2_prc; fi
    __d2_tick
    # 1 回の psql が順に実行した文として並べる (前の文の完了 = 次の文の開始の番号)
    for ((__d2_k = 0; __d2_k < ${#__d2_sq[@]}; __d2_k += 1)); do
      __d2_o=$__d2_n
      [[ $((__d2_k + 1)) -ge ${#__d2_sq[@]} ]] || __d2_o=${__d2_sq[__d2_k + 1]}
      __d2_w '{"ev":"e","seq":'"${__d2_sq[__d2_k]}"',"seq_end":'"$__d2_o"',"ts_end":"'"$__d2_t"'","meta":{'"$__d2_m"'}}'
    done
  fi
  [[ $__d2_tr == 0 ]] || set -T
  return "$__d2_prc"
}

# 読み込み時の準備 (ティアの一覧、書き込み先、スクリプト自身を表す根の span)
__d2_init() {
  local __d2_base __d2_x __d2_item __d2_id __d2_dir __d2_l
  __d2_norm "${D2_TRACE_ROOT:-$PWD}"
  __d2_base=$__d2_r
  export D2_TRACE_ROOT=$__d2_base
  __d2_norm "$D2_TRACE_FILE" "$__d2_base"
  __d2_file=$__d2_r
  export D2_TRACE_FILE=$__d2_file
  __d2_srcname=${D2_TRACE_SRC:-src}
  printf -v __d2_tz '%(%z)T' -1
  [[ ${D2_TRACE_LOAD-} != 1 ]] || __d2_ldall=1
  if [[ -n ${D2_TRACE_SCENARIO-} ]]; then
    __d2_esc "$D2_TRACE_SCENARIO"
    __d2_scj=',"scenario":"'$__d2_j'"'
  fi
  __d2_x=${D2_TRACE_TIERS-}
  while [[ -n $__d2_x ]]; do
    __d2_item=${__d2_x%%,*}
    if [[ $__d2_x == *,* ]]; then __d2_x=${__d2_x#*,}; else __d2_x=''; fi
    [[ $__d2_item == *=* ]] || continue
    __d2_id=${__d2_item%%=*}
    __d2_dir=${__d2_item#*=}
    __d2_id=${__d2_id//[[:space:]]/}
    __d2_dir=${__d2_dir#"${__d2_dir%%[![:space:]]*}"}
    __d2_dir=${__d2_dir%"${__d2_dir##*[![:space:]]}"}
    [[ -n $__d2_id && -n $__d2_dir ]] || continue
    __d2_norm "$__d2_dir" "$__d2_base"
    __d2_tid+=("$__d2_id")
    __d2_tdir+=("${__d2_r%/}/")
  done
  __d2_files[${BASH_SOURCE[0]}]=-
}

# スクリプト自身を表す根の span を書く ($1 = スクリプトの引数の数)。完了の行は書かない (exit を待つ手段が無い。読み手が閉じる)。
# スクリプトの最初のコマンドの直前に呼ぶ (bash 5.1 以前は、BASH_ENV を読む時点の $0 がまだスクリプトのパスでない)
__d2_root() {
  local __d2_l
  [[ -f $0 ]] || return 0
  __d2_classify "$0"
  [[ -n $__d2_ct ]] || return 0
  __d2_tick
  __d2_l='{"ev":"b","seq":'$__d2_n
  case ${D2_TRACE_PARENT-} in
    '' | *[!0-9]*) ;;
    *) __d2_l+=',"parent":'$D2_TRACE_PARENT ;;
  esac
  __d2_l+=$__d2_scj',"kind":"call","name":"'$__d2_cb'","ts":"'$__d2_t'","meta":{"tier":"'$__d2_ct'"'
  [[ -z $__d2_cl ]] || __d2_l+=',"layer":"'$__d2_cl'"'
  __d2_w "$__d2_l"',"component":"'"$__d2_cc"'","fn":"'"$__d2_cb"'","args":'"$1"',"script":true}}'
  export D2_TRACE_PARENT=$__d2_n
}
__d2_init
unset -f __d2_init

set -o functrace
# DEBUG: コマンドごとに走る。深さが変わったときと return コマンドの直前にだけ __d2_dbg を呼ぶ
trap '[[ ${#BASH_SOURCE[@]} -eq $__d2_depth && $BASH_COMMAND != return* ]] || __d2_dbg "$#" "${#BASH_SOURCE[@]}" "$BASH_COMMAND"' DEBUG
# RETURN: 関数の出口と source の終わりで走る。最初のコマンドで $? と return の回数を控える。
# 記録中の span があれば __d2_ret を呼ぶ (その間は functrace を切る。切らないと、中のコマンドごとに DEBUG の trap が走って遅い)。
# 関数の出口では、最後のコマンドで深さを 1 つ戻す (次の DEBUG で __d2_dbg を呼ばずに済ませる。trap の中のコマンドの前にも
# DEBUG が走るので、戻すのは必ず最後)。source の終わりは、DEBUG の側が先に戻している。
# 計装の関数の出口では何もしない
trap '__d2_rc=$? __d2_rg=$((__d2_rd == ${#BASH_SOURCE[@]} ? __d2_rn : 0)); [[ -z ${__d2_seqs[${#BASH_SOURCE[@]}]-} ]] || { set +T; __d2_ret; set -T; }; [[ ${FUNCNAME[0]-} == __d2_* ]] || __d2_depth=$((__d2_sr != ${#BASH_SOURCE[@]} && __d2_depth == ${#BASH_SOURCE[@]} ? __d2_depth - 1 : __d2_depth)) __d2_sr=0 __d2_rd=0 __d2_rn=0' RETURN
__d2_probe
# 次の DEBUG (スクリプトの最初のコマンドの直前。深さ 1) で __d2_dbg を呼ばせて、根の span を書く
__d2_rootp=1 __d2_depth=0 __d2_rd=0 __d2_rn=0

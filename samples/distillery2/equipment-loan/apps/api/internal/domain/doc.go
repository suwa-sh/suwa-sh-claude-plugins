// Package domain は業務のルールの層。期間・予約などの業務の型と検証を置く (ADR 0003・0010)。
// 標準ライブラリだけを使い、handler・usecase・store・app を読み込まない。今日の日付や時刻を読まない (ADR 0006)。
package domain

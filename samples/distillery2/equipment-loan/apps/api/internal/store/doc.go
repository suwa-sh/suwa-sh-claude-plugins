// Package store は DB の読み書きの層。SQL をプレースホルダ付きの文字列で書き、domain の型を返す (ADR 0002・0003)。
// handler と usecase を読み込まない。貸出予約に更新と削除のメソッドを持たない (ADR 0005)。
package store

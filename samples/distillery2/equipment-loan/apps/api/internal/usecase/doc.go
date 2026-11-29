// Package usecase は UC の手順と判定の順番の層 (ADR 0003・0011)。
// 読み書きの口は、この層の中に interface で書き、store がそれを満たす。handler と store を読み込まない。
// 今日の日付や時刻を読まない (ADR 0006)。
package usecase

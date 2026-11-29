// archcheck は API (Go) の依存の向きを検査する (ADR 0003)。
// 決定の記録 (docs/adr/*.md) の front matter の rules[].arch_test のうち、from が apps/api で始まる行を、
// go list の読み込みの一覧と照らす。違反があれば一覧を出して exit 1 で終わる。
//
// 回し方 (リポのルートで): go -C apps/api run ./tools/archcheck
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

const tierPrefix = "apps/api"

type archTest struct {
	From   string `yaml:"from"`
	To     string `yaml:"to"`
	Effect string `yaml:"effect"`
	Level  string `yaml:"level"`
}

type rule struct {
	adr  string
	text string
	from *regexp.Regexp
	to   *regexp.Regexp
}

type frontMatter struct {
	ID    string `yaml:"id"`
	Rules []struct {
		Text     string    `yaml:"text"`
		ArchTest *archTest `yaml:"arch_test"`
	} `yaml:"rules"`
}

type goPackage struct {
	ImportPath   string
	Dir          string
	Imports      []string
	TestImports  []string
	XTestImports []string
}

func main() {
	if err := run(os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "archcheck:", err)
		os.Exit(1)
	}
}

func run(out io.Writer) error {
	root, err := repoRoot()
	if err != nil {
		return err
	}
	rules, err := loadRules(filepath.Join(root, "docs", "adr"))
	if err != nil {
		return err
	}
	pkgs, module, err := listPackages()
	if err != nil {
		return err
	}
	toRepoPath := func(importPath string) (string, bool) {
		if importPath == module {
			return tierPrefix + "/", true
		}
		if strings.HasPrefix(importPath, module+"/") {
			return tierPrefix + "/" + strings.TrimPrefix(importPath, module+"/") + "/", true
		}
		return "", false
	}
	var violations []string
	for _, p := range pkgs {
		from, ok := toRepoPath(p.ImportPath)
		if !ok {
			continue
		}
		imports := append(append(append([]string{}, p.Imports...), p.TestImports...), p.XTestImports...)
		for _, r := range rules {
			if !r.from.MatchString(from) {
				continue
			}
			for _, imp := range imports {
				to, ok := toRepoPath(imp)
				if !ok || to == from {
					continue
				}
				if r.to.MatchString(to) {
					violations = append(violations, fmt.Sprintf("ADR %s: %s が %s を読み込んでいる (%s)", r.adr, strings.TrimSuffix(from, "/"), strings.TrimSuffix(to, "/"), r.text))
				}
			}
		}
	}
	stdViolations, err := checkStdOnly(pkgs, toRepoPath)
	if err != nil {
		return err
	}
	violations = append(violations, stdViolations...)
	sort.Strings(violations)
	if len(violations) > 0 {
		for _, v := range violations {
			_, _ = fmt.Fprintln(out, v)
		}
		return fmt.Errorf("依存の向きの違反が %d 件", len(violations))
	}
	_, _ = fmt.Fprintf(out, "archcheck: %d 件の決まりで、%d 個のパッケージに違反なし\n", len(rules), len(pkgs))
	return nil
}

// stdOnly は、標準ライブラリだけを使うフォルダ (ADR 0003「domain は標準ライブラリだけを使う」)。
// arch_test は自モジュールの中の向きしか書けないので、モジュールの外の読み込みはここで確かめる。
var stdOnly = []struct{ adr, dir, text string }{
	{adr: "0003", dir: tierPrefix + "/internal/domain/", text: "domain は標準ライブラリだけを使う"},
}

// checkStdOnly は、stdOnly のフォルダのパッケージが、Go の標準のパッケージ (go list std) と自分のフォルダの中だけを読み込むことを確かめる。
func checkStdOnly(pkgs []goPackage, toRepoPath func(string) (string, bool)) ([]string, error) {
	out, err := exec.Command("go", "list", "std").Output()
	if err != nil {
		return nil, fmt.Errorf("go list std: %w", err)
	}
	std := map[string]bool{}
	for _, p := range strings.Fields(string(out)) {
		std[p] = true
	}
	var violations []string
	for _, p := range pkgs {
		from, ok := toRepoPath(p.ImportPath)
		if !ok {
			continue
		}
		for _, s := range stdOnly {
			if !strings.HasPrefix(from, s.dir) {
				continue
			}
			imports := append(append(append([]string{}, p.Imports...), p.TestImports...), p.XTestImports...)
			for _, imp := range imports {
				if std[imp] {
					continue
				}
				if to, ok := toRepoPath(imp); ok && strings.HasPrefix(to, s.dir) {
					continue
				}
				violations = append(violations, fmt.Sprintf("ADR %s: %s が標準ライブラリでない %s を読み込んでいる (%s)", s.adr, strings.TrimSuffix(from, "/"), imp, s.text))
			}
		}
	}
	return violations, nil
}

// repoRoot は、作業フォルダから上へたどって docs/adr を持つフォルダを返す。
func repoRoot() (string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return "", err
	}
	for {
		if st, err := os.Stat(filepath.Join(dir, "docs", "adr")); err == nil && st.IsDir() {
			return dir, nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", errors.New("docs/adr を持つリポのルートが見つからない")
		}
		dir = parent
	}
}

func loadRules(adrDir string) ([]rule, error) {
	files, err := filepath.Glob(filepath.Join(adrDir, "[0-9]*.md"))
	if err != nil {
		return nil, err
	}
	var rules []rule
	for _, f := range files {
		fm, err := readFrontMatter(f)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", f, err)
		}
		for _, r := range fm.Rules {
			if r.ArchTest == nil || !strings.HasPrefix(r.ArchTest.From, tierPrefix+"/") {
				continue
			}
			if r.ArchTest.Effect != "forbid" {
				return nil, fmt.Errorf("%s: 知らない effect %q (forbid だけを扱う)", f, r.ArchTest.Effect)
			}
			fromRe, err := globToRegexp(r.ArchTest.From)
			if err != nil {
				return nil, err
			}
			toRe, err := globToRegexp(r.ArchTest.To)
			if err != nil {
				return nil, err
			}
			rules = append(rules, rule{adr: fm.ID, text: r.Text, from: fromRe, to: toRe})
		}
	}
	if len(rules) == 0 {
		return nil, errors.New("from が apps/api で始まる arch_test が 1 つも無い")
	}
	return rules, nil
}

func readFrontMatter(path string) (frontMatter, error) {
	var fm frontMatter
	b, err := os.ReadFile(path)
	if err != nil {
		return fm, err
	}
	parts := bytes.SplitN(b, []byte("\n---"), 2)
	if !bytes.HasPrefix(b, []byte("---")) || len(parts) < 2 {
		return fm, errors.New("front matter が無い")
	}
	err = yaml.Unmarshal(bytes.TrimPrefix(parts[0], []byte("---")), &fm)
	return fm, err
}

// globToRegexp は、arch_test の glob (** と * と {a,b}) を、リポ相対のフォルダのパス (末尾に /) に当てる正規表現にする。
func globToRegexp(glob string) (*regexp.Regexp, error) {
	var b strings.Builder
	b.WriteString("^")
	for i := 0; i < len(glob); i++ {
		c := glob[i]
		switch {
		case c == '*' && i+1 < len(glob) && glob[i+1] == '*':
			b.WriteString(".*")
			i++
		case c == '*':
			b.WriteString("[^/]*")
		case c == '{':
			end := strings.IndexByte(glob[i:], '}')
			if end < 0 {
				return nil, fmt.Errorf("閉じていない { : %s", glob)
			}
			alts := strings.Split(glob[i+1:i+end], ",")
			for k, a := range alts {
				alts[k] = regexp.QuoteMeta(a)
			}
			b.WriteString("(?:" + strings.Join(alts, "|") + ")")
			i += end
		default:
			b.WriteString(regexp.QuoteMeta(string(c)))
		}
	}
	b.WriteString("$")
	return regexp.Compile(b.String())
}

func listPackages() ([]goPackage, string, error) {
	modOut, err := exec.Command("go", "list", "-m").Output()
	if err != nil {
		return nil, "", fmt.Errorf("go list -m: %w", err)
	}
	module := strings.TrimSpace(string(modOut))
	out, err := exec.Command("go", "list", "-json", "./...").Output()
	if err != nil {
		return nil, "", fmt.Errorf("go list -json: %w", err)
	}
	dec := json.NewDecoder(bytes.NewReader(out))
	var pkgs []goPackage
	for {
		var p goPackage
		if err := dec.Decode(&p); errors.Is(err, io.EOF) {
			break
		} else if err != nil {
			return nil, "", err
		}
		pkgs = append(pkgs, p)
	}
	return pkgs, module, nil
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { commandOf, langOf, shellTokens } from "./shellblock.ts";

test("langOf reads marked's class", () => {
  assert.equal(langOf("language-bash"), "bash");
  assert.equal(langOf("hljs language-Shell"), "shell");
  assert.equal(langOf(""), "");
});

test("commandOf drops prompts and console output", () => {
  assert.equal(commandOf("npm test\n", "bash"), "npm test");
  assert.equal(commandOf("$ ls -la\nfile.txt\n$ pwd\n/home", "console"), "ls -la\npwd");
  assert.equal(commandOf("$ git status", "bash"), "git status");
  assert.equal(commandOf("only output", "console"), "only output");
});

test("commandOf keeps a prompted command's continuation lines and heredoc", () => {
  assert.equal(commandOf("$ docker run --rm \\\n    -p 8080:80 \\\n    nginx\n", "console"), "docker run --rm \\\n    -p 8080:80 \\\n    nginx");
  assert.equal(commandOf("$ curl -s https://example.com \\\n  -H 'a: b'\n{\"ok\":true}", "console"), "curl -s https://example.com \\\n  -H 'a: b'");
  assert.equal(commandOf("$ cat > a.txt <<'EOF'\nhello\n$ not a prompt\nEOF\n$ wc -l a.txt\n1 a.txt", "console"), "cat > a.txt <<'EOF'\nhello\n$ not a prompt\nEOF\nwc -l a.txt");
  // An escaped backslash ends the command; a here-string and a shift start no heredoc.
  assert.equal(commandOf("$ echo a\\\\\nout", "console"), "echo a\\\\");
  assert.equal(commandOf("$ cat <<< hi\nhi\n$ echo $((1<<2))\n4", "console"), "cat <<< hi\necho $((1<<2))");
});

test("commandOf does not leak continuation past a heredoc", () => {
  assert.equal(
    commandOf("$ cat <<'EOF' \\\n  > out.txt\nhello\nEOF\nstdout line\n$ ls\nout.txt", "console"),
    "cat <<'EOF' \\\n  > out.txt\nhello\nEOF\nls",
  );
  assert.equal(
    commandOf("$ cat <<'EOF' \\\n  | grep hello \\\n  > out.txt\nhello\nEOF\nstdout line", "console"),
    "cat <<'EOF' \\\n  | grep hello \\\n  > out.txt\nhello\nEOF",
  );
});

test("commandOf handles quotes and # on heredoc lines", () => {
  assert.equal(
    commandOf('$ echo "#1" && cat <<\'EOF\'\nbody\n$ not a prompt\nEOF\nstdout', "console"),
    'echo "#1" && cat <<\'EOF\'\nbody\n$ not a prompt\nEOF',
  );
  assert.equal(
    commandOf("$ echo '#1' && cat <<EOF\nbody\nEOF\nstdout", "console"),
    "echo '#1' && cat <<EOF\nbody\nEOF",
  );
  assert.equal(
    commandOf('$ echo "a\\"#b" && cat <<EOF\nbody\nEOF\nstdout', "console"),
    'echo "a\\"#b" && cat <<EOF\nbody\nEOF',
  );
  assert.equal(
    commandOf("$ echo $# && cat <<EOF\nbody\nEOF\nstdout", "console"),
    "echo $# && cat <<EOF\nbody\nEOF",
  );
  // Real comments and quoted <<EOF must not start a heredoc.
  assert.equal(
    commandOf('$ echo "#1" # <<EOF\nstdout\n$ pwd\n/home', "console"),
    'echo "#1" # <<EOF\npwd',
  );
  assert.equal(
    commandOf('$ echo "<<EOF"\n<<EOF\n$ pwd\n/home', "console"),
    'echo "<<EOF"\npwd',
  );
});

test("shellTokens colors program, sudo, flags, strings, operators and comments", () => {
  const k = (l: string) => shellTokens(l).filter((t) => t.k).map((t) => `${t.k}:${t.t}`);
  assert.deepEqual(k("sudo xcode-select -s /Applications/Xcode.app"), ["sudo:sudo", "cmd:xcode-select", "flag:-s"]);
  assert.deepEqual(k('FOO=1 git commit -m "fix it" && npm test # run'), ["var:FOO=1", "cmd:git", "flag:-m", 'str:"fix it"', "op:&&", "cmd:npm", "com:# run"]);
  assert.equal(shellTokens("a  b").map((t) => t.t).join(""), "a  b");
});

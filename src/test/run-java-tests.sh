#!/bin/sh
# Runs the HtmlSanitizer checks without adding a test dependency to pom.xml.
# Usage: sh src/test/run-java-tests.sh   (from the repository root)
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
mvn -q -o test-compile
jsoup=$(find "$HOME/.m2/repository/org/jsoup/jsoup/1.18.3" -name 'jsoup-1.18.3.jar' | head -n 1)
if [ -z "$jsoup" ]; then
  echo "jsoup jar not found in ~/.m2" >&2
  exit 1
fi
java -cp "target/test-classes:target/classes:$jsoup" com.zhixu.kb.common.HtmlSanitizerTest

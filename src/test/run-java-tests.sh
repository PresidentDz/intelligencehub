#!/bin/sh
# Runs the repository's main-method test classes without adding a JUnit dependency.
# Usage: sh src/test/run-java-tests.sh   (from the repository root)
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
mvn -q -o test-compile
mvn -q -o dependency:build-classpath -Dmdep.outputFile=target/test-classpath.txt
classpath="target/test-classes:target/classes:$(cat target/test-classpath.txt)"

java -cp "$classpath" com.zhixu.kb.common.HtmlSanitizerTest
java -cp "$classpath" com.zhixu.kb.page.PagePermissionResolverTest
java -cp "$classpath" com.zhixu.kb.page.PagePermissionSettingsTest
java -cp "$classpath" com.zhixu.kb.page.DocumentStatisticsTest
java -cp "$classpath" com.zhixu.kb.page.PagePermissionSchemaMigrationTest
java -cp "$classpath" com.zhixu.kb.page.PagePermissionP0IntegrationTest
java -cp "$classpath" com.zhixu.kb.page.PagePermissionRequestIntegrationTest
java -cp "$classpath" com.zhixu.kb.common.LiveErrorNegotiationHttpTest

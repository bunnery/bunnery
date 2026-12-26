#!/bin/sh
# Builds build/executor.jar, one runnable jar with Kotlin's standard library
# in it. Uses kotlinc when it is on PATH; otherwise the Kotlin compiler that
# a Gradle distribution embeds (kotlin-compiler-embeddable, an internal jar
# of Gradle's lib folder), found through GRADLE_HOME, as in the gradle image.
set -eu
cd "$(dirname "$0")"
rm -rf build
mkdir -p build
if command -v kotlinc >/dev/null 2>&1; then
  kotlinc -Werror -jvm-target 17 -include-runtime -d build/executor.jar src/*.kt
  exit 0
fi
lib="${GRADLE_HOME:-}/lib"
compiler=$(ls "$lib"/kotlin-compiler-embeddable-*.jar 2>/dev/null | head -n 1 || true)
if [ -z "${GRADLE_HOME:-}" ] || [ -z "$compiler" ]; then
  echo "build.sh: needs kotlinc on PATH, or GRADLE_HOME pointing at a Gradle distribution" >&2
  exit 1
fi
stdlib=$(ls "$lib"/kotlin-stdlib-[0-9]*.jar | head -n 1)
classpath="$compiler:$stdlib"
for name in kotlin-script-runtime kotlin-reflect kotlin-daemon-embeddable kotlinx-coroutines-core-jvm annotations; do
  for jar in "$lib/$name"-[0-9]*.jar; do
    [ -f "$jar" ] && classpath="$classpath:$jar"
  done
done
java -cp "$classpath" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -classpath "$stdlib" -jvm-target 17 -Werror -d build/classes src/*.kt
(cd build/classes && jar xf "$stdlib" kotlin)
jar --create --file build/executor.jar --main-class ExecutorKt -C build/classes .
rm -rf build/classes

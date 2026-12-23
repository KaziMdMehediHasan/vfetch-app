#!/usr/bin/env bash
# Rebuilds resources/bin/darwin/whisper-cli: a universal (Apple Silicon + Intel), statically linked
# whisper.cpp CLI with the Metal shaders embedded. whisper.cpp publishes no macOS CLI binary, so the
# DMG ships this one inside the app. Same tag as the Windows engine in src/main/binaries-util.ts.
# Needs Xcode command-line tools and cmake (brew install cmake).
set -euo pipefail
TAG="${1:-b5454}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git clone -q --depth 1 --branch "$TAG" https://github.com/ggml-org/whisper.cpp.git "$WORK/src"
common=(-DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_DEPLOYMENT_TARGET=12.0 -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF
  -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON -DGGML_BLAS=ON
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DWHISPER_SDL2=OFF -DWHISPER_CURL=OFF)
cmake -S "$WORK/src" -B "$WORK/arm64" -DCMAKE_OSX_ARCHITECTURES=arm64 "${common[@]}"
# Every Mac that runs macOS 12 has AVX2/FMA/F16C.
cmake -S "$WORK/src" -B "$WORK/x86_64" -DCMAKE_OSX_ARCHITECTURES=x86_64 -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON "${common[@]}"
for a in arm64 x86_64; do cmake --build "$WORK/$a" --config Release -j 8 --target whisper-cli; done
mkdir -p "$ROOT/resources/bin/darwin"
lipo -create "$WORK/arm64/bin/whisper-cli" "$WORK/x86_64/bin/whisper-cli" -output "$ROOT/resources/bin/darwin/whisper-cli"
cp "$WORK/src/LICENSE" "$ROOT/resources/bin/darwin/whisper.cpp-LICENSE"
lipo -info "$ROOT/resources/bin/darwin/whisper-cli"

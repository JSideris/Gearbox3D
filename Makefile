# Directories
SRC_DIR = cpp/src
INCLUDE_DIR = cpp/include
TEST_DIR = cpp/tests
BENCH_DIR = cpp/benchmarks
BUILD_DIR = dist/wasm
HIGHWAY_DIR = third_party/highway

TEST_SRC = $(wildcard $(TEST_DIR)/*.cpp)
BENCH_SRC = $(wildcard $(BENCH_DIR)/*.cpp)
GTEST_LIBS = -lgtest -lgtest_main

# Optional custom Google Test paths (CI sets these; system gtest when unset)
ifdef GTEST_DIR
GTEST_INC = -I$(GTEST_DIR)/include
endif
ifdef GTEST_LIB_DIR
GTEST_LIBS := -L$(GTEST_LIB_DIR) $(GTEST_LIBS)
endif

# Compilers (auto-fallback to sibling emsdk if em++ is not in PATH)
EMCC := $(shell command -v em++ 2>/dev/null || echo ../emsdk/upstream/emscripten/em++)
CXX = g++

# Targets
TARGET = gearbox3d-module
TEST_TARGET = runTests
TEST_TARGET_ST = runTests-st
BENCH_TARGET = runBenchmarks

# Source files
SRC = $(wildcard $(SRC_DIR)/*.cpp) $(wildcard $(SRC_DIR)/world/*.cpp) $(wildcard $(SRC_DIR)/world/fluids/*.cpp) $(wildcard $(SRC_DIR)/solvers/*.cpp)
NATIVE_SRC = $(filter-out $(SRC_DIR)/main.cpp,$(SRC))
HEADERS = $(wildcard $(INCLUDE_DIR)/*.h) $(wildcard $(SRC_DIR)/world/fluids/*.h)

# Outputs
OUTPUT_JS_MT = $(BUILD_DIR)/$(TARGET)-mt.js
OUTPUT_JS_ST = $(BUILD_DIR)/$(TARGET)-st.js
OUTPUT_JS_SCALAR = $(BUILD_DIR)/$(TARGET)-scalar.js

# Research ablation toggle (default: KRB enabled)
ifeq ($(GEARBOX_DISABLE_KRB),1)
KRB_FLAGS = -DGEARBOX_DISABLE_KRB
endif

# Compiler flags
STD_FLAGS = -std=c++17
COMMON_WASM_BASE_FLAGS = $(STD_FLAGS) -O3 -s WASM=1 --bind -s MODULARIZE=1 -s EXPORT_ES6=1 -s ENVIRONMENT='web,worker' -I$(INCLUDE_DIR) -I$(HIGHWAY_DIR)
COMMON_WASM_FLAGS = $(COMMON_WASM_BASE_FLAGS) -msimd128
SCALAR_WASM_FLAGS = $(COMMON_WASM_BASE_FLAGS) -DHWY_COMPILE_ONLY_EMU128
MT_FLAGS = -flto -pthread -s PTHREAD_POOL_SIZE=4 -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=536870912 -s EXPORTED_RUNTIME_METHODS=HEAP8 -DGEARBOX_MT
# HEAP8 is reassigned on the module each time the heap grows (emscripten updateMemoryViews).
ST_FLAGS = -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=536870912 -s EXPORTED_RUNTIME_METHODS=HEAP8

GTEST_FLAGS = $(STD_FLAGS) -O2 -I$(INCLUDE_DIR) -I$(HIGHWAY_DIR) $(GTEST_INC) -pthread -DGEARBOX_MT $(KRB_FLAGS)
GTEST_FLAGS_ST = $(STD_FLAGS) -O2 -I$(INCLUDE_DIR) -I$(HIGHWAY_DIR) $(GTEST_INC) -pthread $(KRB_FLAGS)
BENCH_FLAGS = $(STD_FLAGS) -O3 -march=native -I$(INCLUDE_DIR) -I$(HIGHWAY_DIR) -pthread -DGEARBOX_MT $(KRB_FLAGS)

all: wasm

wasm: $(OUTPUT_JS_MT) $(OUTPUT_JS_ST)

$(OUTPUT_JS_MT): $(SRC) $(HEADERS)
	mkdir -p $(BUILD_DIR)
	$(EMCC) $(COMMON_WASM_FLAGS) $(KRB_FLAGS) $(MT_FLAGS) $(SRC) -o $(OUTPUT_JS_MT)

$(OUTPUT_JS_ST): $(SRC) $(HEADERS)
	mkdir -p $(BUILD_DIR)
	$(EMCC) $(COMMON_WASM_FLAGS) $(KRB_FLAGS) $(ST_FLAGS) $(SRC) -o $(OUTPUT_JS_ST)

wasm-scalar: $(OUTPUT_JS_SCALAR)

$(OUTPUT_JS_SCALAR): $(SRC) $(HEADERS)
	mkdir -p $(BUILD_DIR)
	$(EMCC) $(SCALAR_WASM_FLAGS) $(KRB_FLAGS) $(ST_FLAGS) $(SRC) -o $(OUTPUT_JS_SCALAR)

test: $(TEST_TARGET)

$(TEST_TARGET): $(NATIVE_SRC) $(TEST_SRC) $(HEADERS)
	$(CXX) $(GTEST_FLAGS) -o $(TEST_TARGET) $(NATIVE_SRC) $(TEST_SRC) $(GTEST_LIBS)
	./$(TEST_TARGET)

test-st: $(TEST_TARGET_ST)

$(TEST_TARGET_ST): $(NATIVE_SRC) $(TEST_SRC) $(HEADERS)
	$(CXX) $(GTEST_FLAGS_ST) -o $(TEST_TARGET_ST) $(NATIVE_SRC) $(TEST_SRC) $(GTEST_LIBS)
	./$(TEST_TARGET_ST)

benchmark: $(BENCH_TARGET)

$(BENCH_TARGET): $(NATIVE_SRC) $(BENCH_SRC) $(HEADERS)
	$(CXX) $(BENCH_FLAGS) -o $(BENCH_TARGET) $(NATIVE_SRC) $(BENCH_SRC)
	./$(BENCH_TARGET)

clean:
	rm -rf $(BUILD_DIR) $(TEST_TARGET) $(TEST_TARGET_ST) $(BENCH_TARGET)

.PHONY: all clean wasm wasm-scalar test test-st benchmark

# The C++ reference executor: `make`, or `make SANITIZE=1` for an
# AddressSanitizer and UndefinedBehaviorSanitizer build.

CXX ?= g++
CXXFLAGS ?= -O2
CXXFLAGS += -std=c++20 -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Werror -pthread
ifeq ($(SANITIZE),1)
CXXFLAGS += -O1 -g -fno-omit-frame-pointer -fsanitize=address,undefined -fno-sanitize-recover=undefined
endif

build/bunjobs-executor: src/main.cpp src/crypto.hpp src/json.hpp src/tcp.hpp
	@mkdir -p build
	$(CXX) $(CXXFLAGS) -o $@ src/main.cpp

clean:
	rm -rf build

.PHONY: clean

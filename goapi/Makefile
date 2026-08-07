BINARY := bin/blackbox
PACKAGE := ./cmd/blackbox
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

.PHONY: all build run test test-db cover fmt vet check clean docker

all: check build

build:
	go build -trimpath -ldflags '$(LDFLAGS)' -o $(BINARY) $(PACKAGE)

run:
	go run $(PACKAGE)

test:
	go test ./... -count=1

test-db:
	TEST_DATABASE_URL=$${TEST_DATABASE_URL:-postgres://mcpblackbox:mcpblackbox@localhost:5432/mcpblackbox} go test ./... -count=1

cover:
	go test ./... -count=1 -coverprofile=coverage.out
	go tool cover -func=coverage.out | tail -1

fmt:
	gofmt -l -w .

vet:
	go vet ./...

check: vet test

clean:
	rm -rf bin coverage.out

docker:
	docker build -t mcp-blackbox-goapi:$(VERSION) .

FROM golang:1.23-alpine AS build

WORKDIR /src

RUN apk add --no-cache git

COPY go.mod go.sum ./
RUN go mod download

COPY . .

ARG VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/blackbox ./cmd/blackbox

FROM gcr.io/distroless/static-debian12:nonroot

WORKDIR /app

COPY --from=build /out/blackbox /app/blackbox

EXPOSE 3011

USER nonroot:nonroot

ENTRYPOINT ["/app/blackbox"]

FROM golang:1.26-alpine AS build
WORKDIR /src

COPY services/music-service/go.mod services/music-service/go.sum ./
RUN go mod download

COPY services/music-service/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/music-service ./cmd/server

FROM alpine:3.21
# CA certs for Postgres and Supabase over TLS
RUN apk add --no-cache ca-certificates && adduser -D -H app
USER app
COPY --from=build /out/music-service /usr/local/bin/music-service

EXPOSE 1700
CMD ["music-service"]

FROM golang:1.26-alpine AS build
WORKDIR /src

COPY services/messaging-service/go.mod services/messaging-service/go.sum ./
RUN go mod download

COPY services/messaging-service/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/messaging-service ./cmd/server

FROM alpine:3.21
# CA certs for Atlas, Redis Cloud and FCM over TLS
RUN apk add --no-cache ca-certificates && adduser -D -H app
USER app
COPY --from=build /out/messaging-service /usr/local/bin/messaging-service

EXPOSE 1600
CMD ["messaging-service"]

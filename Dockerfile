FROM oven/bun:1.4.5-alpine

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY src ./src
COPY schema ./schema
COPY examples ./examples

RUN adduser -D -u 10001 tearhealth && chown -R tearhealth:tearhealth /app
USER tearhealth

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["bun", "run", "src/cli/index.ts", "fhir-mcp"]
CMD ["--http-port", "8080", "--http-host", "0.0.0.0", "--base-url", "https://hapi.fhir.org/baseR4", "--state-file", "/app/examples/fhir-proxy-state.json"]

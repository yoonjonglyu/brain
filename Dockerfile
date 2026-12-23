# ==============================================================================
# Brain Agent — Production Multi-Stage Dockerfile (Hermes-style container)
# ==============================================================================

# --- Stage 1: Build & Native Addon Compilation ---
FROM node:22-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    git \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm

COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter ryuis-brain run build

# --- Stage 2: Runtime Container ---
FROM node:22-bookworm-slim AS runner

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    curl \
    python3 \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/python3 /usr/local/bin/python

# Create non-root user
RUN groupadd -r brain && useradd -r -g brain -m -d /home/brain brain

# Copy built application from builder
COPY --from=builder --chown=brain:brain /app /app

# Ensure bin is executable
RUN chmod +x /app/harness/brain/bin/brain.js /app/harness/brain/bin/brain-gateway.js && \
    ln -s /app/harness/brain/bin/brain.js /usr/local/bin/brain && \
    ln -s /app/harness/brain/bin/brain-gateway.js /usr/local/bin/brain-gateway

# Setup working directory, persistent home, and runtime data directory
RUN mkdir -p /workspace /home/brain/.brain /app/data && chown -R brain:brain /workspace /home/brain /app/data

USER brain
ENV NODE_ENV=production
ENV BRAIN_HOME=/home/brain/.brain
ENV BRAIN_WORKSPACE=/workspace
ENV BRAIN_HOST=0.0.0.0
ENV PORT=3199
WORKDIR /workspace

EXPOSE 3199

ENTRYPOINT ["brain"]
CMD ["serve", "3199"]

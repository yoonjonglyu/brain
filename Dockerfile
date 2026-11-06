# ==============================================================================
# Brain Agent — Production Multi-Stage Dockerfile (Hermes-style container)
# ==============================================================================

# --- Stage 1: Build & Native Addon Compilation ---
FROM node:20-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    git \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm

COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile || npm install

COPY . .
RUN pnpm run build

# --- Stage 2: Runtime Container ---
FROM node:20-bookworm-slim AS runner

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user
RUN groupadd -r brain && useradd -r -g brain -m -d /home/brain brain

# Copy built application from builder
COPY --from=builder --chown=brain:brain /app /app

# Ensure bin is executable
RUN chmod +x /app/bin/brain.js /app/bin/brain-gateway.js && \
    ln -s /app/bin/brain.js /usr/local/bin/brain && \
    ln -s /app/bin/brain-gateway.js /usr/local/bin/brain-gateway

# Setup working directory and volumes
RUN mkdir -p /workspace /home/brain/.brain && chown -R brain:brain /workspace /home/brain

USER brain
ENV NODE_ENV=production
ENV BRAIN_HOME=/home/brain/.brain
WORKDIR /workspace

EXPOSE 3000

ENTRYPOINT ["brain"]
CMD ["serve", "3000"]


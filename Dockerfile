# ===== Build stage =====
FROM node:22-bookworm-slim AS build
# build tools เผื่อ argon2/prisma ต้อง compile
RUN apt-get update && apt-get install -y python3 make g++ openssl && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@11.7.0
WORKDIR /app

# copy manifests ก่อน (cache layer)
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY shared/package.json ./shared/
COPY api/package.json ./api/
COPY web/package.json ./web/
# Install EXACTLY what the lockfile says, same as CI does.
#
# This was --no-frozen-lockfile, which meant the image that ships was the one place in the project
# that did not hold the lockfile. CI has installed with --frozen-lockfile since it landed on
# 2026-10-26, so the lockfile is already known to be in sync on every commit that can reach this
# Dockerfile; the image simply was not asking. The two had drifted apart silently.
#
# What the old flag allowed: pnpm re-resolves anything the lockfile does not pin, so two builds of
# ONE commit could produce different dependency trees and nothing would say so. The build log for
# the 5 Nov deploy shows the shape of it — "resolved 920, reused 0", every package fetched fresh,
# and one transient "GET registry.npmjs.org/@prisma%2Fdebug error (unknown). Will retry" that
# recovered. A resolution that came back different instead of failing would have been accepted.
#
# --frozen-lockfile makes that a build failure rather than a silent difference. It costs nothing
# when the lockfile is current, and when it is not, the fix is to commit the lockfile — which the
# same check in CI would already have demanded before the branch could be merged.
RUN pnpm install --frozen-lockfile

# copy source ทั้งหมด
COPY . .

# build web (baked VITE_API_BASE_URL=/api)
ENV VITE_API_BASE_URL=/api
RUN pnpm --filter ./web build

# prisma generate + build api
RUN pnpm --filter ./api exec prisma generate
RUN pnpm --filter ./api build

# ย้าย web build เข้า api/public (ให้ API เสิร์ฟ web)
RUN rm -rf api/public && cp -r web/dist api/public

# ===== Runtime stage =====
FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@11.7.0
WORKDIR /app
ENV NODE_ENV=production

# คัดลอกทั้งแอป (รวม node_modules + prisma engines + public)
COPY --from=build /app /app

WORKDIR /app/api
# Cloud Run ส่ง PORT=8080 มาให้ (แอปอ่าน process.env.PORT อยู่แล้ว)
EXPOSE 8080
# startup.sh เพิ่ม connection_limit=1 ให้ DATABASE_URL ก่อนรัน migrate + server
COPY startup.sh ./startup.sh
RUN chmod +x startup.sh
CMD ["./startup.sh"]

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
# What the old flag allowed, stated correctly on the second attempt: NOT that pnpm was re-resolving
# every build. Both builds log "Lockfile is up to date, resolution step is skipped" — the one with
# the flag and the one without — so resolution was already being skipped. The first version of this
# comment cited "resolved 920, reused 0" as evidence of re-resolution, and that was wrong: "reused
# 0" means nothing came from the pnpm STORE CACHE, which is simply what a fresh container looks
# like.
#
# What it allowed is narrower and still worth closing: on the day the lockfile is NOT current, the
# old flag let the build resolve around it and carry on silently, where this one stops. That day
# arrives via a merge that touches a dependency, and the cost of finding out from a drifted image
# instead of a failed build is the whole reason to ask.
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
# The server compile needs a little over Node's default heap (about 2 GB on Cloud Build's default
# 8 GB machine): on 2026-12-30 it ran out ("JavaScript heap out of memory") on 2 of 4 builds. 4 GB
# for this one step only; NODE_OPTIONS is not set as ENV, so the runtime stage and the live app
# keep Node's default and their 1 GiB.
RUN NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter ./api build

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
# startup.sh starts the server. It no longer changes DATABASE_URL: the pool and the query time
# limit are set in api/src/prisma/prisma.service.ts buildUrl().
COPY startup.sh ./startup.sh
RUN chmod +x startup.sh
CMD ["./startup.sh"]

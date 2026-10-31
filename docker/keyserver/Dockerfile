FROM node:20-slim

# udevadm is required by serialport to list serial ports on Linux
RUN apt-get update \
    && apt-get install -y --no-install-recommends udev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN npm install --omit=dev serialport@13 ws@8 \
    && npm cache clean --force

# Build context = project root. docker-compose.yml bind-mounts keyserver.js over this copy for development.
COPY RP5/server/keyserver.js /app/keyserver.js

CMD ["node", "/app/keyserver.js"]
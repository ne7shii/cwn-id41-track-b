FROM node:22-bookworm-slim
WORKDIR /app/web
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY --from=ai_common /prompt.json /app/ai/common/prompt.json
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3430
CMD ["sh", "-c", "npm run migrate && exec node node_modules/next/dist/bin/next start -H 0.0.0.0 -p 3430"]
